import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Tone } from '../components/ui';
import { formatDate } from '../format';
import { t, tn } from '../i18n';
import { api, API_BASE } from './client';

/**
 * Ending a customer (round 3, C4): a facility's request to end the service, the operator's
 * scheduling with the agreed end date, the export encrypted to the facility's own age key and
 * closing. Patient records stay in the national record whatever happens here. The administrator
 * sees the export's status, size and hash – never its key, its file or a link.
 */

export type OffboardingStatus = 'REQUESTED' | 'SCHEDULED' | 'EXPORT_READY' | 'CLOSED' | 'WITHDRAWN';
export type ExportStatus = 'NONE' | 'RUNNING' | 'READY' | 'FAILED';
export type CloseBlocker = 'NOT_SCHEDULED' | 'END_NOT_PASSED' | 'NOT_CONFIRMED' | 'EXPORT_RUNNING';

export const OPEN_STATUSES: OffboardingStatus[] = ['REQUESTED', 'SCHEDULED', 'EXPORT_READY'];
export const isScheduled = (s: OffboardingStatus) => s === 'SCHEDULED' || s === 'EXPORT_READY';

/** The reason and the operator's note, as long as the server takes them. */
export const REASON_MAX = 1000;
export const NOTE_MAX = 1000;

interface OffboardingBase {
  id: string;
  facilityId: string;
  facilityName: string;
  status: OffboardingStatus;
  requestedAt: string;
  requestedByName: string;
  reason: string | null;
  wishedEndAt: string | null;
  agreedEndAt: string | null;
  agreedEndPassed: boolean;
  /** The operator's note, shown to the facility's directors. */
  notes: string | null;
  export: {
    status: ExportStatus;
    sizeBytes: number | null;
    sha256: string | null;
    finishedAt: string | null;
    downloadedAt: string | null;
    onServer: boolean;
    deleteAfter: string | null;
  };
  directorConfirmedAt: string | null;
  directorConfirmedByName: string | null;
  closedAt: string | null;
  closeBlockers: CloseBlocker[];
}

/** As the facility's directors see it. */
export interface DirectorOffboarding extends OffboardingBase {
  exportRecipient: string | null;
  linkExpiresAt: string | null;
}

/** As the administrator sees it. */
export interface AdminOffboarding extends OffboardingBase {
  facilityCode: string;
  facilityActive: boolean;
  closedByName: string | null;
}

export interface OpenWork {
  admitted: number;
  inEmergency: number;
  upcomingAppointments: number;
  referralsWaiting: number;
  labOrdersOpen: number;
}

export interface MyOffboarding {
  current: DirectorOffboarding | null;
  past: DirectorOffboarding[];
  openWork: OpenWork | null;
  linkHours: number;
}

/* ------------------------------------------------------------------ labels ------------------- */

export const statusLabel = (s: OffboardingStatus) =>
  ({
    REQUESTED: t('Requested|offboarding'),
    SCHEDULED: t('Scheduled|offboarding'),
    EXPORT_READY: t('Export ready|offboarding'),
    CLOSED: t('Closed|offboarding'),
    WITHDRAWN: t('Withdrawn|offboarding'),
  })[s] ?? s;

export const STATUS_TONE: Record<OffboardingStatus, Tone> = {
  REQUESTED: 'warning',
  SCHEDULED: 'info',
  EXPORT_READY: 'info',
  CLOSED: 'neutral',
  WITHDRAWN: 'neutral',
};

export const exportStatusLabel = (s: ExportStatus) =>
  ({
    NONE: t('Not started|export'),
    RUNNING: t('Being prepared|export'),
    READY: t('Ready|export'),
    FAILED: t('Failed|export'),
  })[s] ?? s;

export const blockerLabel = (b: CloseBlocker) =>
  ({
    NOT_SCHEDULED: t('The end of the service is not scheduled.'),
    END_NOT_PASSED: t('The agreed end date has not passed yet.'),
    NOT_CONFIRMED: t('No director has confirmed yet.'),
    EXPORT_RUNNING: t('An export is being prepared.'),
  })[b] ?? b;

/** A date-only value ("2027-03-31") as a date, the same day in every time zone. */
export const dayText = (d: string | null | undefined) => (d ? formatDate(`${d}T12:00:00`) : '—');

/** Today's date in this browser ("YYYY-MM-DD"), for the earliest date a form offers. */
export function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * What is wrong with an age public key as typed, before the server checks it with the age library
 * itself: a secret key pasted by mistake, or something that is not an age1… key (age prints it in
 * lower case; at most 100 characters).
 */
export function recipientProblem(raw: string): string | undefined {
  const key = raw.trim();
  if (/^AGE-SECRET-KEY-/i.test(key)) {
    return t(
      'This is a secret key: never share it. Enter the public key (age1…) that belongs to it.',
    );
  }
  if (!key) return undefined;
  const lower = key.toLowerCase();
  if (
    (key !== lower && key !== key.toUpperCase()) ||
    lower.length > 100 ||
    !/^age1[0-9a-z]+$/.test(lower)
  ) {
    return t(
      'This is not an age public key. A public key starts with age1 and is printed by age-keygen.',
    );
  }
  return undefined;
}

/**
 * The full address of a download link the server gave as a path under the API. The link itself is
 * the credential (single-use, 72 hours, only its hash on the server), without the session: a form
 * sent to it (POST) downloads the file, here or on another computer, where opening the address
 * shows a page with that form. Opening it alone, as link checkers do, uses nothing.
 */
export const downloadUrl = (path: string) =>
  new URL(`${API_BASE}${path}`, window.location.origin).href;

/** The open work as lines to read, leaving out what is zero. */
export function openWorkLines(w: OpenWork): string[] {
  const lines: [number, string, string][] = [
    [w.admitted, '{count} patient admitted', '{count} patients admitted'],
    [
      w.inEmergency,
      '{count} patient in the emergency department',
      '{count} patients in the emergency department',
    ],
    [
      w.upcomingAppointments,
      '{count} appointment booked from today',
      '{count} appointments booked from today',
    ],
    [
      w.referralsWaiting,
      '{count} referral waiting for your facility',
      '{count} referrals waiting for your facility',
    ],
    [
      w.labOrdersOpen,
      '{count} laboratory order without a result',
      '{count} laboratory orders without a result',
    ],
  ];
  return lines.filter(([n]) => n > 0).map(([n, one, other]) => tn(n, one, other));
}

/* ------------------------------------------------------------------ directors --------------- */

const KEY = ['offboarding'] as const;

export function useMyOffboarding() {
  return useQuery({
    queryKey: [...KEY, 'mine'],
    queryFn: () => api<MyOffboarding>('/offboarding'),
    // While an export is prepared, look again every 10 seconds.
    refetchInterval: (q) => (q.state.data?.current?.export.status === 'RUNNING' ? 10_000 : 60_000),
  });
}

function useDirectorAction<I>(path: (id: string) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body?: I }) =>
      api<DirectorOffboarding>(path(id), { method: 'POST', body: body ?? {} }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
    },
  });
}

export function useRequestEnd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string; wishedEndAt?: string }) =>
      api<DirectorOffboarding>('/offboarding', { method: 'POST', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useWithdrawEnd = () =>
  useDirectorAction<{ reason?: string }>((id) => `/offboarding/${id}/withdraw`);
export const useStartExport = () =>
  useDirectorAction<{ recipient: string }>((id) => `/offboarding/${id}/export`);
export const useConfirmEnd = () => useDirectorAction<never>((id) => `/offboarding/${id}/confirm`);

export function useDownloadLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ path: string; expiresAt: string }>(`/offboarding/${id}/download-link`, {
        method: 'POST',
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

/* ------------------------------------------------------------------ administrator ------------ */

const ADMIN_KEY = ['admin', 'offboardings'] as const;

export function useOffboardings(state: 'open' | 'closed' | 'all' = 'open') {
  return useQuery({
    queryKey: [...ADMIN_KEY, 'list', state],
    queryFn: () =>
      api<{
        items: AdminOffboarding[];
        counts: { requested: number; scheduled: number; readyToClose: number };
      }>('/admin/offboardings', { query: { state } }),
    refetchInterval: 5 * 60_000,
  });
}

export function useFacilityOffboarding(facilityId: string) {
  return useQuery({
    queryKey: [...ADMIN_KEY, 'facility', facilityId],
    queryFn: () =>
      api<{ current: AdminOffboarding | null; past: AdminOffboarding[] }>(
        `/admin/organizations/${facilityId}/offboarding`,
      ),
  });
}

function useAdminAction<I>(path: (id: string) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body?: I }) =>
      api<AdminOffboarding>(path(id), { method: 'POST', body: body ?? {} }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ADMIN_KEY });
      // The subscription may have been cancelled, the facility closed.
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });
}

export const useScheduleEnd = () =>
  useAdminAction<{ agreedEndAt: string; note: string }>(
    (id) => `/admin/offboardings/${id}/schedule`,
  );
/** The facility stays: withdrawn by the operator, also once scheduled. */
export const useOperatorWithdraw = () =>
  useAdminAction<{ note: string }>((id) => `/admin/offboardings/${id}/withdraw`);
export const useCloseOffboarding = () =>
  useAdminAction<never>((id) => `/admin/offboardings/${id}/close`);
