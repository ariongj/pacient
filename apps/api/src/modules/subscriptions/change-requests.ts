import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type Executor } from '../../db/client.js';
import {
  facilities,
  facilityOffboardings,
  subscriptionChangeKindEnum,
  subscriptionChangeRequests,
  subscriptionChangeStatusEnum,
  subscriptionPlans,
  users,
  type SubscriptionChangePayload,
} from '../../db/schema.js';
import { conflict } from '../../lib/errors.js';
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
 * accepted while its change is possible on the subscription as it is, and an approval is refused
 * (409, saying why) once it is not – the plan was withdrawn from the catalogue, the subscription
 * ended or its end of the service is agreed, a reactivation no longer means what was asked. A
 * request belongs to the contract it was asked for: the system closes it (CLOSED, with a note and
 * no decider) when that subscription ends, is started again, gets an agreed end of the service,
 * or when the operator makes the same change by hand (closePendingChangeRequests). Nothing here
 * restricts sign-in, accounts or clinical work (H74).
 */

export const CHANGE_KINDS = subscriptionChangeKindEnum.enumValues;
export const CHANGE_STATUSES = subscriptionChangeStatusEnum.enumValues;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
export type SubscriptionChangeKind = ChangeKind;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];
export type ChangeRequest = typeof subscriptionChangeRequests.$inferSelect;
export type ReactivateAction = NonNullable<SubscriptionChangePayload['action']>;
type Actor = Pick<AuthContext, 'userId' | 'role' | 'facilityId'>;

/** Where a director's notification of the decision takes them. */
export const DIRECTOR_REQUESTS_LINK = '/director/subscription#change-requests';

const ended = (s: Subscription) => s.status === 'CANCELLED' || s.status === 'EXPIRED';

/**
 * What reactivating means for the subscription as it is now – the meaning a REACTIVATE request
 * stores when the director asks: a suspension is lifted (also one with a cancellation scheduled:
 * that stays), otherwise a scheduled cancellation is withdrawn. Null when there is neither.
 */
export function reactivateActionOf(
  s: Pick<Subscription, 'status' | 'cancelAtPeriodEnd'>,
): ReactivateAction | null {
  if (s.status === 'SUSPENDED') return 'LIFT_SUSPENSION';
  if (s.cancelAtPeriodEnd) return 'WITHDRAW_CANCELLATION';
  return null;
}

/** An offboarding is open until it is closed or withdrawn; its end is agreed once scheduled. */
const OPEN_OFFBOARDING = ['REQUESTED', 'SCHEDULED', 'EXPORT_READY'] as const;
const AGREED_OFFBOARDING: readonly string[] = ['SCHEDULED', 'EXPORT_READY'];

/** The facility's open offboarding (there is at most one), or null. */
async function openOffboardingOf(executor: Executor, facilityId: string) {
  const [row] = await executor
    .select({ status: facilityOffboardings.status })
    .from(facilityOffboardings)
    .where(
      and(
        eq(facilityOffboardings.facilityId, facilityId),
        inArray(facilityOffboardings.status, [...OPEN_OFFBOARDING]),
      ),
    );
  return row ?? null;
}

const ACTION_UNKNOWN =
  'This request does not say whether it is to lift the suspension or to withdraw the cancellation. Decline it; the director can ask again.';

/**
 * Why the requested change cannot be made to the subscription as it is now (a 409 message), or
 * null when it can. Written for both sides: the director reads it when asking, the administrator
 * when approving (the messages only an approval can meet are written for the administrator).
 */
export async function changeBlocker(
  executor: Executor,
  s: Subscription,
  kind: ChangeKind,
  payload: SubscriptionChangePayload,
  now = new Date(),
): Promise<string | null> {
  if (ended(s)) return 'The subscription has ended, so it can no longer be changed.';
  // The end of the service is agreed in the contract (round 3, C4): the subscription ends as
  // agreed, and only the operator changes or undoes that. A director's request would contradict
  // it – a reactivation would withdraw the cancellation the offboarding scheduled.
  const offboarding = await openOffboardingOf(executor, s.facilityId);
  if (offboarding && AGREED_OFFBOARDING.includes(offboarding.status)) {
    return 'The end of the service for your facility is agreed, so its subscription is no longer changed on request. Contact the service operator.';
  }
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
      // The directors asked to end the service themselves: staying starts with withdrawing that.
      if (offboarding) {
        return 'Your facility has asked to end the service. Withdraw that request first to reactivate the subscription.';
      }
      // Exactly what was asked, never the other meaning: a request to lift a suspension that was
      // lifted since must not withdraw a cancellation asked for later, nor the reverse.
      switch (payload.action) {
        case 'LIFT_SUSPENSION':
          if (s.status !== 'SUSPENDED') {
            return 'The suspension was lifted after the request, so there is nothing to reactivate.';
          }
          // Reactivating then ends the subscription as scheduled: the opposite of what was asked.
          return cancellationDue(s, now)
            ? 'The cancellation date has passed: the subscription ends as scheduled and cannot be reactivated.'
            : null;
        case 'WITHDRAW_CANCELLATION':
          if (!s.cancelAtPeriodEnd) {
            return 'No cancellation is scheduled any more, so there is nothing to withdraw.';
          }
          // Withdrawing alone would leave it suspended while the directors read "approved".
          if (s.status === 'SUSPENDED') {
            return 'The subscription was suspended after the request. Reactivate it first, then approve the request – or decline it.';
          }
          return null;
        default:
          if (!reactivateActionOf(s)) {
            return 'The subscription is neither suspended nor cancelled at the end of the period, so there is nothing to reactivate.';
          }
          // Stored before the meaning was recorded: which of the two was meant is not known.
          return ACTION_UNKNOWN;
      }
  }
}

/**
 * Applies an approved request to the row-locked subscription in the caller's transaction, through
 * the administrator's own logic (changes.ts): the same rules, history entries and directors'
 * notifications as the administrator's forms, with the administrator who approved as the one who
 * changed it. The decision note goes with the history entry of the change (the directors read
 * it), never into the audit. A cancellation needs a reason in the history: the operator's note,
 * else the director's. `fromRequest` tells changes.ts that the change is this request's: nothing
 * is closed as done by hand, and the reason is audited only as given.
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
  const fromRequest = request.id;
  switch (request.kind) {
    case 'PLAN':
      // The plan with its catalogue price and seat limit, as the director compared it and the
      // approval dialog shows it: seats bought for the old plan do not carry over.
      await changeSubscription(
        tx,
        s,
        { planId: p.planId, seats: null, note: decisionNote, fromRequest },
        ctx,
        meta,
      );
      return;
    case 'SEATS':
      await changeSubscription(
        tx,
        s,
        { seats: p.seats, note: decisionNote, fromRequest },
        ctx,
        meta,
      );
      return;
    case 'CYCLE':
      await changeSubscription(
        tx,
        s,
        { billingCycle: p.cycle, note: decisionNote, fromRequest },
        ctx,
        meta,
      );
      return;
    case 'CANCEL':
      await cancelSubscription(
        tx,
        s,
        { atPeriodEnd: true, reason: decisionNote ?? request.note ?? '', fromRequest },
        ctx,
        meta,
      );
      return;
    case 'REACTIVATE':
      if (p.action === 'LIFT_SUSPENSION') {
        await reactivateSubscription(tx, s, { note: decisionNote, fromRequest }, ctx, meta);
      } else if (p.action === 'WITHDRAW_CANCELLATION') {
        await withdrawCancellation(tx, s, ctx, meta, { note: decisionNote, fromRequest });
      } else {
        // changeBlocker refuses it first; which of the two was meant is never guessed.
        throw conflict(ACTION_UNKNOWN);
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

/* ------------------------------------------------------------------ closed by the system ----- */

export type CloseReason = 'ENDED' | 'RESTARTED' | 'OFFBOARDING' | 'DONE_BY_OPERATOR';

/**
 * The note of a request the system closes, per reason: plain English like every decision note,
 * shown to the directors and the operator (translated where it is shown: the web dictionaries,
 * and the server's messages for the notification).
 */
export const CLOSED_NOTES: Record<CloseReason, string> = {
  ENDED: 'Closed without a decision: the subscription it was asked for has ended.',
  RESTARTED:
    'Closed without a decision: a new subscription was started in place of the one it was asked for. Ask again if the change is still needed.',
  OFFBOARDING:
    'Closed without a decision: the end of the service for your facility is agreed. Contact the service operator about any change.',
  DONE_BY_OPERATOR:
    'Closed without a decision: the service operator has changed this part of the subscription directly since. Ask again if a change is still needed.',
};

const CLOSED_TITLES: Record<ChangeKind, string> = {
  PLAN: 'Your facility’s request to change the plan was closed without a decision',
  SEATS: 'Your facility’s request for more staff accounts was closed without a decision',
  CYCLE: 'Your facility’s request to change the billing cycle was closed without a decision',
  CANCEL:
    'Your facility’s request to cancel the subscription at the end of the period was closed without a decision',
  REACTIVATE:
    'Your facility’s request to reactivate the subscription was closed without a decision',
};

const OTHER_ACTION: Record<ReactivateAction, ReactivateAction> = {
  LIFT_SUSPENSION: 'WITHDRAW_CANCELLATION',
  WITHDRAW_CANCELLATION: 'LIFT_SUSPENSION',
};

/**
 * Closes the subscription's pending change requests (of `kinds`, or all) in the caller's
 * transaction: status CLOSED, now, no decider, the reason's note. A request belongs to the contract
 * it was asked for – when that ends (`ENDED`, however it ends), is started again on the same row
 * (`RESTARTED`), gets an agreed end of the service (`OFFBOARDING`), or when the operator makes that
 * change by hand (`DONE_BY_OPERATOR`), the request is never applied to what the subscription has
 * become, and the one-per-kind index is free for a new request. With `reactivate`, only REACTIVATE
 * requests that asked for that (or did not say) are closed: lifting a suspension by hand leaves a
 * request to withdraw the cancellation waiting. The facility's directors are told of each one
 * (important, as of a decision). Nothing is audited here: the request keeps what happened, and the
 * change that closed it is audited by whoever made it. Returns how many were closed.
 */
export async function closePendingChangeRequests(
  tx: Executor,
  subscriptionId: string,
  reason: CloseReason,
  kinds?: SubscriptionChangeKind[],
  opts: { reactivate?: ReactivateAction } = {},
): Promise<number> {
  if (kinds && !kinds.length) return 0;
  const r = subscriptionChangeRequests;
  const closed = await tx
    .update(r)
    .set({
      status: 'CLOSED',
      decidedAt: new Date(),
      decidedById: null,
      decisionNote: CLOSED_NOTES[reason],
    })
    .where(
      and(
        eq(r.subscriptionId, subscriptionId),
        eq(r.status, 'PENDING'),
        kinds ? inArray(r.kind, kinds) : undefined,
        opts.reactivate
          ? sql`(${r.kind} <> 'REACTIVATE' OR ${r.payload}->>'action' IS DISTINCT FROM ${OTHER_ACTION[opts.reactivate]})`
          : undefined,
      ),
    )
    .returning();
  if (!closed.length) return 0;
  const directors = await directorsOf(closed[0]!.facilityId, tx);
  for (const request of closed) {
    await notifyUsers(
      directors,
      {
        type: 'subscription',
        title: CLOSED_TITLES[request.kind],
        body: CLOSED_NOTES[reason],
        link: DIRECTOR_REQUESTS_LINK,
        important: true,
      },
      tx,
    );
  }
  return closed.length;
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
  /** The requested plan's name and catalogue seat limit (PLAN requests). */
  planName: requestedPlan.name,
  planSeatLimit: requestedPlan.seatLimit,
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
 * names the director who withdrew it; one the system closed (CLOSED) names no one, only its note.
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
    /** What approving a PLAN request gives: the plan's own seat limit (null: no limit). */
    planSeatLimit: r.planSeatLimit,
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
