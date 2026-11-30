import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type Executor } from '../../db/client.js';
import {
  facilities,
  subscriptionChangeKindEnum,
  subscriptionChangeRequests,
  subscriptionChangeStatusEnum,
  subscriptionPlans,
  users,
  type SubscriptionChangePayload,
} from '../../db/schema.js';
import type { AuthContext, RequestMeta } from '../../lib/http.js';
import { notifyUsers } from '../notifications/notifications.service.js';
import {
  cancelSubscription,
  changeSubscription,
  reactivateSubscription,
  withdrawCancellation,
} from './changes.js';
import {
  cancellationDue,
  directorsOf,
  seatLimitOf,
  type Subscription,
} from './subscriptions.service.js';

/**
 * Directors' requests to change their facility's subscription (subscription_change_requests): what
 * can be asked, whether it can (still) be done, applying it on approval through changes.ts, and
 * telling the directors of the decision. Round 3, builder C1.
 *
 * The same check runs when a director asks and when the operator approves: a request is only
 * accepted while its change is possible, and an approval is refused (409, saying why) once it is
 * not – the plan was withdrawn from the catalogue, the subscription ended or was changed meanwhile.
 * Nothing here restricts sign-in, accounts or clinical work (H74).
 */

export const CHANGE_KINDS = subscriptionChangeKindEnum.enumValues;
export const CHANGE_STATUSES = subscriptionChangeStatusEnum.enumValues;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];
export type ChangeRequest = typeof subscriptionChangeRequests.$inferSelect;
type Actor = Pick<AuthContext, 'userId' | 'role' | 'facilityId'>;

/** Where a director's notification of the decision takes them. */
export const DIRECTOR_REQUESTS_LINK = '/director/subscription#change-requests';

const ended = (s: Subscription) => s.status === 'CANCELLED' || s.status === 'EXPIRED';

/**
 * Why the requested change cannot be made to the subscription as it is now (a 409 message), or
 * null when it can. Written for both sides: the director reads it when asking, the administrator
 * when approving.
 */
export async function changeBlocker(
  executor: Executor,
  s: Subscription,
  kind: ChangeKind,
  payload: SubscriptionChangePayload,
  now = new Date(),
): Promise<string | null> {
  if (ended(s)) return 'The subscription has ended, so it can no longer be changed.';
  switch (kind) {
    case 'PLAN': {
      const [plan] = payload.planId
        ? await executor
            .select({ id: subscriptionPlans.id, isActive: subscriptionPlans.isActive })
            .from(subscriptionPlans)
            .where(eq(subscriptionPlans.id, payload.planId))
        : [];
      if (!plan || !plan.isActive) return 'The requested plan is no longer offered.';
      if (plan.id === s.planId) return 'The subscription is already on the requested plan.';
      return null;
    }
    case 'SEATS': {
      const limit = seatLimitOf(s);
      if (limit === null) return 'The subscription already has no limit on staff accounts.';
      if (typeof payload.seats !== 'number' || payload.seats <= limit) {
        return 'The subscription already has at least the requested number of staff accounts.';
      }
      return null;
    }
    case 'CYCLE':
      // A subscription that ends with its period does not renew, so it has no next cycle.
      if (s.cancelAtPeriodEnd) {
        return 'A cancellation is scheduled, so the subscription does not renew with another billing cycle.';
      }
      if ((s.nextBillingCycle ?? s.billingCycle) === payload.cycle) {
        return 'The subscription already renews with the requested billing cycle.';
      }
      return null;
    case 'CANCEL':
      if (s.status === 'SUSPENDED') {
        return 'A suspended subscription cannot be cancelled at the end of the period. Contact the service operator.';
      }
      if (s.cancelAtPeriodEnd) return 'The cancellation is already scheduled';
      return null;
    case 'REACTIVATE':
      if (s.status === 'SUSPENDED') {
        // Reactivating then ends the subscription as scheduled: the opposite of what was asked.
        return cancellationDue(s, now)
          ? 'The cancellation date has passed: the subscription ends as scheduled and cannot be reactivated.'
          : null;
      }
      if (s.cancelAtPeriodEnd) return null;
      return 'The subscription is neither suspended nor cancelled at the end of the period, so there is nothing to reactivate.';
  }
}

/**
 * Applies an approved request to the row-locked subscription in the caller's transaction, through
 * the administrator's own logic (changes.ts): the same rules, history entries, audit entries and
 * directors' notifications as the administrator's forms, with the administrator who approved as
 * the one who changed it. The decision note goes with the history entry (the directors read it).
 * A cancellation needs a reason in the history: the operator's note, else the director's.
 */
export async function applyChange(
  tx: Executor,
  s: Subscription,
  request: ChangeRequest,
  decisionNote: string | null,
  ctx: Actor,
  meta: RequestMeta,
) {
  const p = request.payload;
  switch (request.kind) {
    case 'PLAN':
      await changeSubscription(tx, s, { planId: p.planId, note: decisionNote }, ctx, meta);
      return;
    case 'SEATS':
      await changeSubscription(tx, s, { seats: p.seats, note: decisionNote }, ctx, meta);
      return;
    case 'CYCLE':
      await changeSubscription(tx, s, { billingCycle: p.cycle, note: decisionNote }, ctx, meta);
      return;
    case 'CANCEL':
      await cancelSubscription(
        tx,
        s,
        { atPeriodEnd: true, reason: decisionNote ?? request.note ?? '' },
        ctx,
        meta,
      );
      return;
    case 'REACTIVATE':
      if (s.status === 'SUSPENDED') {
        await reactivateSubscription(tx, s, { note: decisionNote }, ctx, meta);
      } else {
        await withdrawCancellation(tx, s, ctx, meta);
      }
      return;
  }
}

const DECISION_TITLES: Record<'APPROVED' | 'DECLINED', Record<ChangeKind, string>> = {
  APPROVED: {
    PLAN: 'The service operator approved your facility’s request to change the plan',
    SEATS: 'The service operator approved your facility’s request for more staff accounts',
    CYCLE: 'The service operator approved your facility’s request to change the billing cycle',
    CANCEL:
      'The service operator approved your facility’s request to cancel the subscription at the end of the period',
    REACTIVATE:
      'The service operator approved your facility’s request to reactivate the subscription',
  },
  DECLINED: {
    PLAN: 'The service operator declined your facility’s request to change the plan',
    SEATS: 'The service operator declined your facility’s request for more staff accounts',
    CYCLE: 'The service operator declined your facility’s request to change the billing cycle',
    CANCEL:
      'The service operator declined your facility’s request to cancel the subscription at the end of the period',
    REACTIVATE:
      'The service operator declined your facility’s request to reactivate the subscription',
  },
};

/**
 * Tells the facility's active directors of the decision – every one of them, not only the one who
 * asked: the subscription is the facility's. Important, so it is e-mailed to those who get the
 * important notifications. Never names the administrator.
 */
export async function notifyDecision(
  executor: Executor,
  request: ChangeRequest,
  decision: 'APPROVED' | 'DECLINED',
) {
  await notifyUsers(
    await directorsOf(request.facilityId, executor),
    {
      type: 'subscription',
      title: DECISION_TITLES[decision][request.kind],
      link: DIRECTOR_REQUESTS_LINK,
      important: true,
    },
    executor,
  );
}

/* ------------------------------------------------------------------ reading ------------------ */

const requester = alias(users, 'change_requester');
const decider = alias(users, 'change_decider');
const requestedPlan = alias(subscriptionPlans, 'requested_plan');

const columns = {
  id: subscriptionChangeRequests.id,
  facilityId: subscriptionChangeRequests.facilityId,
  facilityName: facilities.name,
  facilityCode: facilities.code,
  subscriptionId: subscriptionChangeRequests.subscriptionId,
  kind: subscriptionChangeRequests.kind,
  payload: subscriptionChangeRequests.payload,
  /** The requested plan's name (PLAN requests). */
  planName: requestedPlan.name,
  note: subscriptionChangeRequests.note,
  status: subscriptionChangeRequests.status,
  createdAt: subscriptionChangeRequests.createdAt,
  requestedById: subscriptionChangeRequests.requestedById,
  requestedByName: requester.fullName,
  decidedAt: subscriptionChangeRequests.decidedAt,
  decidedById: subscriptionChangeRequests.decidedById,
  decidedByName: decider.fullName,
  decisionNote: subscriptionChangeRequests.decisionNote,
};

/** Pending first (the oldest first: the queue), then the decided ones, the latest first. */
const queueOrder = [
  sql`${subscriptionChangeRequests.status} <> 'PENDING'`,
  sql`CASE WHEN ${subscriptionChangeRequests.status} = 'PENDING' THEN ${subscriptionChangeRequests.createdAt} END ASC`,
  desc(
    sql`coalesce(${subscriptionChangeRequests.decidedAt}, ${subscriptionChangeRequests.createdAt})`,
  ),
  desc(subscriptionChangeRequests.id),
];

export function changeRequestsFrom() {
  return db
    .select(columns)
    .from(subscriptionChangeRequests)
    .innerJoin(facilities, eq(facilities.id, subscriptionChangeRequests.facilityId))
    .innerJoin(requester, eq(requester.id, subscriptionChangeRequests.requestedById))
    .leftJoin(decider, eq(decider.id, subscriptionChangeRequests.decidedById))
    .leftJoin(
      requestedPlan,
      sql`${requestedPlan.id}::text = ${subscriptionChangeRequests.payload}->>'planId'`,
    )
    .$dynamic();
}

export type ChangeRequestRow = Awaited<ReturnType<typeof changeRequestsFrom>>[number];

export async function listChangeRequests(where: SQL | undefined, limit: number, offset: number) {
  return changeRequestsFrom()
    .where(where)
    .orderBy(...queueOrder)
    .limit(limit)
    .offset(offset);
}

/**
 * A request as the facility's directors see it: the operator's decision is "the service
 * operator's", without the administrator's name (as in the subscription history); a withdrawal
 * names the director who withdrew it.
 */
export function forDirector(r: ChangeRequestRow) {
  const byOperator = r.status === 'APPROVED' || r.status === 'DECLINED';
  return {
    id: r.id,
    kind: r.kind,
    payload: r.payload,
    planName: r.planName,
    note: r.note,
    status: r.status,
    createdAt: r.createdAt,
    requestedBy: { id: r.requestedById, fullName: r.requestedByName },
    decidedAt: r.decidedAt,
    decidedBy:
      !byOperator && r.decidedById ? { id: r.decidedById, fullName: r.decidedByName ?? '' } : null,
    byOperator,
    decisionNote: r.decisionNote,
  };
}

/** A request as the administrator sees it: with its facility and who decided. */
export function forAdmin(r: ChangeRequestRow) {
  return {
    id: r.id,
    facility: { id: r.facilityId, name: r.facilityName, code: r.facilityCode },
    subscriptionId: r.subscriptionId,
    kind: r.kind,
    payload: r.payload,
    planName: r.planName,
    note: r.note,
    status: r.status,
    createdAt: r.createdAt,
    requestedBy: { id: r.requestedById, fullName: r.requestedByName },
    decidedAt: r.decidedAt,
    decidedBy: r.decidedById ? { id: r.decidedById, fullName: r.decidedByName ?? '' } : null,
    decisionNote: r.decisionNote,
  };
}

export async function pendingCount(where?: SQL) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(subscriptionChangeRequests)
    .where(and(eq(subscriptionChangeRequests.status, 'PENDING'), where));
  return row?.n ?? 0;
}
