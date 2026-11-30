import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import { PLATFORM_KEY, type NoticeKind, type NoticeTone, type Paged } from './platform';
import { getLocale } from '../i18n';

/**
 * Notices and maintenance windows (round 3, C2): the administrator's Notices page, and the
 * status of the service when the API cannot be reached (status.json, published with the web app).
 */

export type NoticeState = 'CURRENT' | 'UPCOMING' | 'PAST' | 'WITHDRAWN';

/** A notice as the administrator sees it: every language, who published or withdrew it. */
export interface AdminNotice {
  id: string;
  kind: NoticeKind;
  tone: NoticeTone;
  textSq: string;
  textSr: string | null;
  textEn: string | null;
  startsAt: string;
  endsAt: string | null;
  notifyByEmail: boolean;
  reminderSentAt: string | null;
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
  withdrawnAt: string | null;
  withdrawnById: string | null;
  withdrawnByName: string | null;
  state: NoticeState;
}

export interface AdminNotices {
  current: AdminNotice[];
  upcoming: AdminNotice[];
  past: Paged<AdminNotice>;
}

export interface NewNotice {
  kind: NoticeKind;
  tone: NoticeTone;
  textSq: string;
  textSr: string | null;
  textEn: string | null;
  /** Left out: from now. */
  startsAt?: string;
  endsAt: string | null;
  notifyByEmail: boolean;
}

const NOTICES_KEY = ['admin', 'notices'] as const;

export function useAdminNotices(page: number) {
  return useQuery({
    queryKey: [...NOTICES_KEY, page],
    queryFn: () => api<AdminNotices>('/admin/notices', { query: { page, pageSize: 20 } }),
    placeholderData: keepPreviousData,
    // A notice starts and ends by the clock: the lists follow without a reload.
    refetchInterval: 60_000,
  });
}

/** Publishing or withdrawing refreshes the lists and the notices every page shows. */
function useNoticeMutation<TVars, TResult>(request: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: NOTICES_KEY });
      void qc.invalidateQueries({ queryKey: PLATFORM_KEY });
    },
  });
}

export const usePublishNotice = () =>
  useNoticeMutation((body: NewNotice) =>
    api<AdminNotice & { recipients: number }>('/admin/notices', { method: 'POST', body }),
  );

export const useWithdrawNotice = () =>
  useNoticeMutation((id: string) =>
    api<AdminNotice>(`/admin/notices/${id}/withdraw`, { method: 'POST', body: {} }),
  );

/* ------------------------------------------------------------------ when the API is down ----- */

/**
 * Whether a failed request means that the API cannot be reached: no answer at all (the network,
 * DNS, a timeout) or a gateway's answer in its place (502, 503, 504). Any other answer came from
 * the API itself.
 */
export const isUnreachable = (err: unknown) =>
  Boolean(err) && (!(err instanceof ApiError) || [502, 503, 504].includes(err.status));

export interface ServiceStatus {
  message: string | null;
  updatedAt: Date | null;
}

const STATUS_MAX = 500;

/** The message in the reader's language: a plain text, or one per language (Albanian fallback). */
function statusMessage(raw: unknown): string | null {
  const text = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, STATUS_MAX) : null;
  if (raw && typeof raw === 'object') {
    const byLocale = raw as Record<string, unknown>;
    return text(byLocale[getLocale()]) ?? text(byLocale.sq);
  }
  return text(raw);
}

/**
 * The operator's status of the service, published with the web app (deploy/status.json, written
 * into the Pages build): fetched from the app's own origin – never from anywhere else – and only
 * when the API cannot be reached. Anything that is not such a file (none published: the server
 * answers with the app's page) counts as no message.
 */
async function fetchServiceStatus(): Promise<ServiceStatus> {
  const none = { message: null, updatedAt: null };
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}status.json`, {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok || !/json/i.test(res.headers.get('content-type') ?? '')) return none;
    const data = (await res.json()) as { message?: unknown; updatedAt?: unknown };
    const updatedAt =
      typeof data.updatedAt === 'string' && !Number.isNaN(Date.parse(data.updatedAt))
        ? new Date(data.updatedAt)
        : null;
    return { message: statusMessage(data.message), updatedAt };
  } catch {
    return none;
  }
}

export function useServiceStatus(enabled: boolean) {
  return useQuery({
    queryKey: ['service-status', getLocale()],
    queryFn: fetchServiceStatus,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}
