import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatNumber } from '../format';
import { t } from '../i18n';
import { api } from './client';
import type { BillingCycle } from './subscriptions';

/*
 * Directors ask, the operator decides: requests to change a facility's subscription (more seats,
 * another plan, the other billing cycle, cancelling at the end of the period, reactivating), and
 * how ready a new customer is ("Getting started"). Nothing here ever restricts sign-in, accounts or
 * clinical work. Round 3, builder C1.
 */

export const CHANGE_KINDS = ['SEATS', 'PLAN', 'CYCLE', 'CANCEL', 'REACTIVATE'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
/** CLOSED: by the system – the subscription ended, restarted, is ending, or was changed by hand. */
export type ChangeStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN' | 'CLOSED';

/** What was asked: only the fields of its kind are set. */
export interface ChangePayload {
  planId?: string;
  seats?: number | null;
  cycle?: BillingCycle;
  atPeriodEnd?: boolean;
  /** REACTIVATE: what reactivating meant when it was asked (absent on old requests). */
  action?: 'LIFT_SUSPENSION' | 'WITHDRAW_CANCELLATION';
}

interface ChangeRequestBase {
  id: string;
  kind: ChangeKind;
  payload: ChangePayload;
  /** The requested plan's name (PLAN requests). */
  planName: string | null;
  /** The director's note to the operator. */
  note: string | null;
  status: ChangeStatus;
  createdAt: string;
  requestedBy: { id: string; fullName: string };
  decidedAt: string | null;
  /**
   * The operator's reason (declined) or note (approved), shown to the directors; for a CLOSED
   * request the system's fixed English note – show it with decisionNoteText().
   */
  decisionNote: string | null;
}

/** A request as the facility's directors see it: the operator's decision is not signed by name. */
export interface MyChangeRequest extends ChangeRequestBase {
  /** The director who withdrew it; null for the operator's decisions. */
  decidedBy: { id: string; fullName: string } | null;
  byOperator: boolean;
}

export interface AdminChangeRequest extends ChangeRequestBase {
  facility: { id: string; name: string; code: string };
  subscriptionId: string;
  /** PLAN: the requested plan's catalogue seat limit, which approving gives (null: no limit). */
  planSeatLimit: number | null;
  decidedBy: { id: string; fullName: string } | null;
}

export interface AdminChangeRequestList {
  items: AdminChangeRequest[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  /** Pending requests (of the facility, when filtered by one). */
  pending: number;
}

export interface ComparedPlan {
  id: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  currency: string;
  seatLimit: number | null;
  features: string[];
  isActive: boolean;
  /** The facility's own plan (listed even when it is no longer offered). */
  current: boolean;
}

/** What a director sends: one form per kind. */
export type ChangeRequestInput =
  | { kind: 'SEATS'; seats: number; note?: string | null }
  | { kind: 'PLAN'; planId: string; note?: string | null }
  | { kind: 'CYCLE'; cycle: BillingCycle; note?: string | null }
  | { kind: 'CANCEL'; note: string }
  | { kind: 'REACTIVATE'; note?: string | null };

export const READINESS_STEPS = [
  'DIRECTOR_INVITED',
  'DIRECTOR_ACTIVATED',
  'DIRECTOR_TWO_STEP',
  'BILLING_DETAILS',
  'AGREEMENTS',
  'STAFF_ACTIVATED',
  'STAFF_SIGN_IN',
] as const;
export type ReadinessStepKey = (typeof READINESS_STEPS)[number];

export interface ReadinessStep {
  key: ReadinessStepKey;
  done: boolean;
  /** When it was done; for STAFF_SIGN_IN the latest staff sign-in, also when it is too old. */
  date: string | null;
  count?: number;
  target?: number;
  invited?: number;
  days?: number;
  /** BILLING_DETAILS: empty fields; AGREEMENTS: agreements still to accept. */
  missing?: string[];
}

export interface Readiness {
  facilityId: string;
  /** Billing details and agreements are asked of customers only. */
  customer: boolean;
  percent: number;
  complete: boolean;
  steps: ReadinessStep[];
}

export interface TrialEndingItem {
  facilityId: string;
  facilityName: string;
  facilityCode: string;
  trialEndsAt: string;
  cancelAtPeriodEnd: boolean;
  readinessPercent: number;
  open: ReadinessStepKey[];
}

/* ------------------------------------------------------------------ queries ------------------ */

const KEY = ['changerequests'] as const;

export function usePlanComparison(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'plans'],
    queryFn: () => api<{ items: ComparedPlan[] }>('/subscription/plans').then((r) => r.items),
    enabled,
  });
}

export function useMyChangeRequests(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'mine'],
    queryFn: () =>
      api<{ items: MyChangeRequest[] }>('/subscription/change-requests').then((r) => r.items),
    enabled,
  });
}

/**
 * Readiness, the director's own and the operator's per facility. Its steps are completed on other
 * pages (two-step sign-in, the agreements, staff invitations), so it is fetched again whenever a
 * card showing it appears; actions on the same page invalidate READINESS_KEY.
 */
export const READINESS_KEY = [...KEY, 'readiness'] as const;

export function useMyReadiness() {
  return useQuery({
    queryKey: [...READINESS_KEY, 'mine'],
    queryFn: () => api<Readiness>('/subscription/readiness'),
    refetchOnMount: 'always',
  });
}

/** The operator's queue: pending requests, or every request of one facility. */
export function useChangeRequestQueue(filters: { facilityId?: string; status?: string } = {}) {
  return useQuery({
    queryKey: [...KEY, 'queue', filters],
    queryFn: () =>
      api<AdminChangeRequestList>('/admin/change-requests', {
        query: {
          status: filters.status ?? 'PENDING',
          facilityId: filters.facilityId ?? '',
          pageSize: 50,
        },
      }),
  });
}

export function useOrganizationReadiness(facilityId: string) {
  return useQuery({
    queryKey: [...READINESS_KEY, facilityId],
    queryFn: () => api<Readiness>(`/admin/organizations/${facilityId}/readiness`),
    refetchOnMount: 'always',
  });
}

export function useTrialsEndingNotReady() {
  return useQuery({
    queryKey: [...KEY, 'trials-ending'],
    queryFn: () =>
      api<{ items: TrialEndingItem[] }>('/admin/readiness/trials-ending').then((r) => r.items),
  });
}

/* ------------------------------------------------------------------ changes ------------------ */

/**
 * A request, a withdrawal or a decision. An approval changes the subscription, so every
 * subscription view, the overview and the facility lists are refreshed as well.
 */
function useChangeMutation<V, R>(fn: (vars: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });
}

export const useAskForChange = () =>
  useChangeMutation((body: ChangeRequestInput) =>
    api<MyChangeRequest>('/subscription/change-requests', { method: 'POST', body }),
  );

export const useWithdrawChange = () =>
  useChangeMutation((id: string) =>
    api<MyChangeRequest>(`/subscription/change-requests/${id}/withdraw`, {
      method: 'POST',
      body: {},
    }),
  );

export const useDecideChange = () =>
  useChangeMutation(
    ({ id, decision, note }: { id: string; decision: 'approve' | 'decline'; note: string }) =>
      api<AdminChangeRequest>(`/admin/change-requests/${id}/${decision}`, {
        method: 'POST',
        body: { note: note || null },
      }),
  );

/* ------------------------------------------------------------------ wording ------------------ */

export const changeKindLabel = (k: ChangeKind) =>
  ({
    SEATS: t('More staff accounts|change request'),
    PLAN: t('Another plan|change request'),
    CYCLE: t('Billing cycle|change request'),
    CANCEL: t('Cancel at the end of the period|change request'),
    REACTIVATE: t('Reactivate|change request'),
  })[k] ?? k;

export const changeStatusLabel = (s: ChangeStatus) =>
  ({
    PENDING: t('Waiting for the operator|change request'),
    APPROVED: t('Approved|change request'),
    DECLINED: t('Declined|change request'),
    WITHDRAWN: t('Withdrawn|change request'),
    CLOSED: t('Closed|change request'),
  })[s] ?? s;

export const CHANGE_STATUS_TONE = {
  PENDING: 'warning',
  APPROVED: 'success',
  DECLINED: 'danger',
  WITHDRAWN: 'neutral',
  CLOSED: 'neutral',
} as const;

/**
 * A decision note as shown: the operator's own words as written; the system's note of a CLOSED
 * request is one of a few fixed English texts (change-requests.ts CLOSED_NOTES), translated here.
 */
export const decisionNoteText = (r: Pick<ChangeRequestBase, 'status' | 'decisionNote'>) =>
  r.decisionNote && r.status === 'CLOSED' ? t(r.decisionNote) : r.decisionNote;

/** What was asked, in one line: "60 staff accounts", "Hospital plan", "Yearly". */
export function describeChange(r: Pick<ChangeRequestBase, 'kind' | 'payload' | 'planName'>) {
  switch (r.kind) {
    case 'SEATS':
      return typeof r.payload.seats === 'number'
        ? t('{count} staff accounts in total', { count: formatNumber(r.payload.seats) })
        : null;
    case 'PLAN':
      return r.planName ? t('{plan} plan', { plan: r.planName }) : null;
    case 'CYCLE':
      if (!r.payload.cycle) return null;
      return r.payload.cycle === 'YEARLY'
        ? t('Billed yearly from the renewal')
        : t('Billed monthly from the renewal');
    case 'CANCEL':
      return t('The subscription ends with the current period');
    case 'REACTIVATE':
      return r.payload.action === 'LIFT_SUSPENSION'
        ? t('Lift the suspension')
        : r.payload.action === 'WITHDRAW_CANCELLATION'
          ? t('Withdraw the scheduled cancellation')
          : null;
  }
}

/** "80 %", as VAT rates are written (formatRate). */
export const percentText = (n: number) => `${formatNumber(n)} %`;

export const readinessStepLabel = (k: ReadinessStepKey) =>
  ({
    DIRECTOR_INVITED: t('Invite a director'),
    DIRECTOR_ACTIVATED: t('A director activates the account'),
    DIRECTOR_TWO_STEP: t('A director turns on two-step sign-in'),
    BILLING_DETAILS: t('Complete the billing details'),
    AGREEMENTS: t('Accept the agreements'),
    STAFF_ACTIVATED: t('Invite staff and have them activate their accounts'),
    STAFF_SIGN_IN: t('Staff sign in at least once a week'),
  })[k] ?? k;

const BILLING_FIELD_LABELS: Record<string, () => string> = {
  legalName: () => t('Legal name'),
  businessNumber: () => t('Business number (NUI)'),
  billingAddress: () => t('Billing address'),
};

/** A step's detail: how many of how many, what is missing, when staff last signed in. */
export function readinessDetail(
  s: ReadinessStep,
  agreementLabel: (kind: string) => string,
): string | null {
  if (s.key === 'STAFF_ACTIVATED') {
    const waiting = (s.invited ?? 0) - (s.count ?? 0);
    const base = t('{count} active, {target} needed', {
      count: formatNumber(s.count ?? 0),
      target: formatNumber(s.target ?? 0),
    });
    return waiting > 0
      ? `${base} · ${t('{count} not activated yet', { count: formatNumber(waiting) })}`
      : base;
  }
  if (s.key === 'BILLING_DETAILS' && s.missing?.length) {
    return t('Missing: {fields}', {
      fields: s.missing.map((f) => BILLING_FIELD_LABELS[f]?.() ?? f).join(', '),
    });
  }
  if (s.key === 'AGREEMENTS' && s.missing?.length) {
    return t('Still to accept: {agreements}', {
      agreements: s.missing.map(agreementLabel).join(', '),
    });
  }
  if (s.key === 'STAFF_SIGN_IN' && !s.done) {
    return s.date ? null : t('No staff member has signed in yet');
  }
  return null;
}
