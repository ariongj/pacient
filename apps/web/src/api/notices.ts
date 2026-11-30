import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, NetworkError } from './client';
import { PLATFORM_KEY, type NoticeKind, type NoticeTone, type Paged } from './platform';
import { getLocale, type Locale } from '../i18n';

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
 * DNS, a refused connection, a timeout: a NetworkError from the client) or a gateway's answer in
 * its place (502, 503, 504). Any other answer came from the API itself, and any other error – a
 * passkey the browser refused, a bug on the page – is not about the API at all.
 */
export const isUnreachable = (err: unknown) =>
  err instanceof NetworkError || (err instanceof ApiError && [502, 503, 504].includes(err.status));

/**
 * Whether a failed request on the way to signing in – the public operator details and notices,
 * the password or the code – means that the service is unavailable: the API cannot be reached, or
 * it answered with its own server error. These requests do nothing one person can get wrong, so a
 * 500 there means the API cannot work at all (its database refuses connections, for one), and
 * nobody can sign in.
 */
export const isSignInUnavailable = (err: unknown) =>
  isUnreachable(err) || (err instanceof ApiError && err.status === 500);

export interface ServiceStatus {
  message: string | null;
  /**
   * The language of `message` when status.json gave one per language (Albanian where the reader's
   * was missing), so the page can mark it for screen readers; null for a single plain text.
   */
  messageLocale: Locale | null;
  updatedAt: Date | null;
}

const STATUS_MAX = 500;

/** The message in the reader's language: a plain text, or one per language (Albanian fallback). */
function statusMessage(raw: unknown): { text: string; locale: Locale | null } | null {
  const text = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, STATUS_MAX) : null;
  if (raw && typeof raw === 'object') {
    const byLocale = raw as Record<string, unknown>;
    const locale = getLocale();
    const own = text(byLocale[locale]);
    if (own) return { text: own, locale };
    const albanian = text(byLocale.sq);
    return albanian ? { text: albanian, locale: 'sq' } : null;
  }
  const plain = text(raw);
  return plain ? { text: plain, locale: null } : null;
}

/**
 * The time of the status. prepare-pages.mjs writes it in UTC with its offset (…Z); a time without
 * one would be read in the browser's zone, so it is not shown rather than shown wrong.
 */
const OFFSET = /(Z|[+-]\d{2}:\d{2})$/i;

/**
 * The operator's status of the service, published with the web app (deploy/status.json, written
 * into the Pages build): fetched from the app's own origin – never from anywhere else – and only
 * when the API cannot be reached. Anything that is not such a file (none published: the server
 * answers with the app's page) counts as no message.
 */
async function fetchServiceStatus(): Promise<ServiceStatus> {
  const none = { message: null, messageLocale: null, updatedAt: null };
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}status.json`, {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok || !/json/i.test(res.headers.get('content-type') ?? '')) return none;
    const data = (await res.json()) as { message?: unknown; updatedAt?: unknown };
    const updatedAt =
      typeof data.updatedAt === 'string' &&
      OFFSET.test(data.updatedAt) &&
      !Number.isNaN(Date.parse(data.updatedAt))
        ? new Date(data.updatedAt)
        : null;
    const message = statusMessage(data.message);
    return { message: message?.text ?? null, messageLocale: message?.locale ?? null, updatedAt };
  } catch {
    return none;
  }
}

export const SERVICE_STATUS_KEY = ['service-status'] as const;

/**
 * Read again each time it is shown and on "Try again" (ServiceUnavailable): the operator may have
 * published a new message since.
 */
export function useServiceStatus(enabled: boolean) {
  return useQuery({
    queryKey: [...SERVICE_STATUS_KEY, getLocale()],
    queryFn: fetchServiceStatus,
    enabled,
    staleTime: 60_000,
    refetchOnMount: 'always',
    retry: false,
  });
}
