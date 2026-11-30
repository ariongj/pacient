import { and, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../../db/client.js';
import { facilityOffboardings, subscriptionPlans, subscriptions } from '../../db/schema.js';
import { badRequest, conflict } from '../../lib/errors.js';
import type { AuthContext, RequestMeta } from '../../lib/http.js';
import { closePendingChangeRequests, type ChangeKind } from './change-requests.js';
import {
  auditChange,
  cancellationDue,
  endAsScheduled,
  endSubscription,
  inTrialWindow,
  issueInvoice,
  notifyDirectors,
  notifyLifted,
  overdueInvoices,
  periodFrom,
  planPrice,
  recordEvent,
  recordScheduledCycle,
  seatsUsed,
  type Subscription,
} from './subscriptions.service.js';

/**
 * The changes an administrator makes to a running subscription – plan, seats, price and billing
 * cycle; cancelling; withdrawing a scheduled cancellation; reactivating – each with its history
 * entries, audit and the directors' notifications, inside the caller's transaction. The routes of
 * admin.routes.ts call them on a row-locked subscription, and so do the approval of a director's
 * change request (round 3, C1) and the scheduling of an offboarding (round 3, C4): the same rules,
 * the same history and audit, whoever asked. `ctx` is the administrator who decided.
 *
 * A change made by hand closes a director's waiting request for the same change (it was asked of
 * the subscription as it was before); `fromRequest` – the id of the request being approved – marks
 * the change as that request's own, which closes nothing.
 */
type Admin = Pick<AuthContext, 'userId' | 'role' | 'facilityId'>;

/** A plan by id: 400 when it does not exist or, unless allowed, is no longer offered. */
export async function loadPlan(executor: Executor, planId: string, mustBeActive = true) {
  const [plan] = await executor
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.id, planId));
  if (!plan) throw badRequest('Plan not found');
  if (mustBeActive && !plan.isActive) throw badRequest('This plan is no longer offered');
  return plan;
}

export interface SubscriptionChange {
  planId?: string;
  billingCycle?: 'MONTHLY' | 'YEARLY';
  /** Null: the plan's seat limit. */
  seats?: number | null;
  /** The price per the chosen cycle; without it a new plan or cycle takes the catalogue price. */
  priceCents?: number;
  note?: string | null;
  /** The director's request this change applies (its approval); unset for a change by hand. */
  fromRequest?: string;
}

/**
 * Plan, seats and price change now (the next invoice uses them). A new billing cycle waits for
 * the renewal: the running period was invoiced with its cycle and price and keeps them – also when
 * its invoice is voided and issued again. It is stored as a scheduled change with the price per
 * new cycle, and choosing the current cycle again withdraws it. A trial has no invoiced period, so
 * its cycle changes at once.
 */
export async function changeSubscription(
  tx: Executor,
  s: Subscription,
  input: SubscriptionChange,
  ctx: Admin,
  meta?: RequestMeta,
) {
  if (s.status === 'CANCELLED' || s.status === 'EXPIRED') {
    throw conflict('This subscription has ended. Start a new one instead.');
  }
  const planChanged = input.planId !== undefined && input.planId !== s.planId;
  const plan = await loadPlan(tx, input.planId ?? s.planId, planChanged);
  // The cycle the subscription renews with (a change may already be scheduled).
  const upcoming = s.nextBillingCycle ?? s.billingCycle;
  const target = input.billingCycle ?? upcoming;
  const trial = inTrialWindow(s);
  const scheduled = !trial && target !== s.billingCycle;
  // The price field is the price per the chosen cycle. A new plan or cycle takes the catalogue
  // price unless a price was agreed.
  let billingCycle = s.billingCycle;
  let price = s.priceCents;
  let nextBillingCycle: Subscription['nextBillingCycle'] = null;
  let nextPriceCents: number | null = null;
  if (scheduled) {
    nextBillingCycle = target;
    nextPriceCents =
      input.priceCents ??
      (planChanged || target !== upcoming || s.nextPriceCents === null
        ? planPrice(plan, target)
        : s.nextPriceCents);
    if (planChanged) price = planPrice(plan, s.billingCycle);
  } else {
    billingCycle = target;
    price =
      input.priceCents ??
      (planChanged || target !== s.billingCycle ? planPrice(plan, target) : s.priceCents);
  }
  const seats = input.seats !== undefined ? input.seats : s.seats;
  // A new plan brings its seat limit; the one agreed with the old plan no longer applies.
  const planSeatLimit = planChanged ? plan.seatLimit : s.planSeatLimit;
  const set = {
    planId: plan.id,
    billingCycle,
    priceCents: price,
    nextBillingCycle,
    nextPriceCents,
    seats,
    planSeatLimit,
  };
  await tx.update(subscriptions).set(set).where(eq(subscriptions.id, s.id));
  const note = input.note ?? null;
  // The note goes with the first history entry of the change.
  let noted = false;
  const once = () => {
    const n = noted ? null : note;
    noted = true;
    return n;
  };
  if (planChanged) {
    await recordEvent(tx, {
      subscription: s,
      type: 'PLAN_CHANGED',
      actor: ctx,
      fromPlanId: s.planId,
      toPlanId: plan.id,
      note: once(),
    });
  }
  if (billingCycle !== s.billingCycle) {
    await recordEvent(tx, {
      subscription: s,
      type: 'CYCLE_CHANGED',
      actor: ctx,
      data: { from: s.billingCycle, to: billingCycle },
      note: once(),
    });
  } else if (
    nextBillingCycle !== s.nextBillingCycle ||
    (nextBillingCycle && nextPriceCents !== s.nextPriceCents)
  ) {
    await recordEvent(tx, {
      subscription: s,
      type: 'CYCLE_CHANGED',
      actor: ctx,
      data: nextBillingCycle
        ? {
            from: s.billingCycle,
            to: nextBillingCycle,
            priceCents: nextPriceCents,
            currency: s.currency,
            effectiveAt: s.currentPeriodEnd,
            scheduled: true,
          }
        : { from: s.nextBillingCycle, to: s.billingCycle, withdrawn: true },
      note: once(),
    });
  }
  if (seats !== s.seats) {
    await recordEvent(tx, {
      subscription: s,
      type: 'SEATS_CHANGED',
      actor: ctx,
      data: { from: s.seats, to: seats, used: await seatsUsed(s.facilityId, tx) },
      note: once(),
    });
  }
  if (price !== s.priceCents) {
    await recordEvent(tx, {
      subscription: s,
      type: 'PRICE_CHANGED',
      actor: ctx,
      data: { from: s.priceCents, to: price, currency: s.currency },
      note: once(),
    });
  }
  await auditChange(tx, ctx, s, { event: 'CHANGED', ...set }, meta);
  if (planChanged) {
    await notifyDirectors(tx, s.facilityId, 'Your facility’s subscription was changed');
  }
  if (!input.fromRequest) {
    const done: ChangeKind[] = [];
    if (planChanged) done.push('PLAN');
    if (seats !== s.seats) done.push('SEATS');
    if (billingCycle !== s.billingCycle || nextBillingCycle !== s.nextBillingCycle) {
      done.push('CYCLE');
    }
    await closePendingChangeRequests(tx, s.id, 'DONE_BY_OPERATOR', done);
  }
}

/**
 * Cancels now or at the end of the period (of a trial: at its end). Cancelling now leaves the open
 * invoices – also the one of the current period – open: they are still owed, and are paid or
 * voided before the facility can subscribe again. The reason goes into the history; applying a
 * director's request (`fromRequest`), its reason is free text of the director or the approving
 * administrator, so the audit records only that a reason was given and which request it was.
 */
export async function cancelSubscription(
  tx: Executor,
  s: Subscription,
  input: { atPeriodEnd: boolean; reason: string; fromRequest?: string },
  ctx: Admin,
  meta?: RequestMeta,
) {
  if (s.status === 'CANCELLED' || s.status === 'EXPIRED') {
    throw conflict('This subscription has already ended');
  }
  if (input.atPeriodEnd) {
    if (s.status === 'SUSPENDED') {
      throw conflict('A suspended subscription can only be cancelled now');
    }
    if (s.cancelAtPeriodEnd) throw conflict('The cancellation is already scheduled');
    await tx
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: true })
      .where(eq(subscriptions.id, s.id));
    const endsAt =
      s.status === 'TRIAL' ? (s.trialEndsAt ?? s.currentPeriodEnd) : s.currentPeriodEnd;
    await recordEvent(tx, {
      subscription: s,
      type: 'CANCELLATION_SCHEDULED',
      actor: ctx,
      data: { endsAt },
      note: input.reason,
    });
    await auditChange(
      tx,
      ctx,
      s,
      input.fromRequest
        ? { event: 'CANCELLATION_SCHEDULED', reasonGiven: true, fromRequest: input.fromRequest }
        : { event: 'CANCELLATION_SCHEDULED', reason: input.reason },
      meta,
    );
    await notifyDirectors(tx, s.facilityId, 'Your facility’s subscription will end on {date}', {
      date: endsAt,
    });
    if (!input.fromRequest) {
      await closePendingChangeRequests(tx, s.id, 'DONE_BY_OPERATOR', ['CANCEL']);
    }
    return;
  }
  await endSubscription(tx, s, { at: new Date(), actor: ctx, meta, note: input.reason });
}

/**
 * Withdraws a cancellation scheduled for the end of the period: the subscription continues. The
 * note (an approval's) goes into the history. Refused while the end of the service is agreed with
 * the facility (an offboarding scheduled, round 3 C4): that cancellation is the agreement's, and
 * withdrawing it alone would be undone by the offboarding job – with contradicting notices to the
 * directors and, at the period end, a renewal invoiced past the agreed end.
 */
export async function withdrawCancellation(
  tx: Executor,
  s: Subscription,
  ctx: Admin,
  meta?: RequestMeta,
  input: { note?: string | null; fromRequest?: string } = {},
) {
  if (!s.cancelAtPeriodEnd) throw conflict('No cancellation is scheduled');
  const [agreed] = await tx
    .select({ id: facilityOffboardings.id })
    .from(facilityOffboardings)
    .where(
      and(
        eq(facilityOffboardings.facilityId, s.facilityId),
        inArray(facilityOffboardings.status, ['SCHEDULED', 'EXPORT_READY']),
      ),
    );
  if (agreed) {
    throw conflict(
      'The end of the service is agreed for this facility. If it stays, withdraw the end of the service first.',
    );
  }
  await tx
    .update(subscriptions)
    .set({ cancelAtPeriodEnd: false })
    .where(eq(subscriptions.id, s.id));
  await recordEvent(tx, {
    subscription: s,
    type: 'CANCELLATION_WITHDRAWN',
    actor: ctx,
    note: input.note ?? null,
  });
  await auditChange(tx, ctx, s, { event: 'CANCELLATION_WITHDRAWN' }, meta);
  await notifyDirectors(tx, s.facilityId, 'Your facility’s subscription will continue');
  if (!input.fromRequest) {
    await closePendingChangeRequests(tx, s.id, 'DONE_BY_OPERATOR', ['REACTIVATE'], {
      reactivate: 'WITHDRAW_CANCELLATION',
    });
  }
}

/**
 * Reactivates a suspended subscription. A trial whose end date has not passed is a trial again.
 * With invoices still overdue it becomes "past due" with a fresh grace period (the administrator's
 * decision to give more time); otherwise active. A period that ended while suspended starts again
 * now, with its invoice (no back-billing) – unless a cancellation was scheduled for its end: then
 * the subscription ends as scheduled, without a new period or invoice, with the administrator's
 * note in the history, and the outcome says so ('ENDED').
 */
export async function reactivateSubscription(
  tx: Executor,
  s: Subscription,
  input: { note?: string | null; fromRequest?: string },
  ctx: Admin,
  meta?: RequestMeta,
): Promise<'REACTIVATED' | 'ENDED'> {
  if (s.status !== 'SUSPENDED') throw conflict('Only a suspended subscription can be reactivated');
  const now = new Date();
  const note = input.note ?? null;
  if (cancellationDue(s, now)) {
    await endAsScheduled(tx, s, { actor: ctx, meta, now, note });
    return 'ENDED';
  }
  const overdue = (await overdueInvoices(tx, s.id, now)).length;
  const trial = inTrialWindow(s) && s.trialEndsAt! > now;
  const status = trial ? 'TRIAL' : overdue ? 'PAST_DUE' : 'ACTIVE';
  const newPeriod = !trial && s.currentPeriodEnd <= now;
  const [updated] = await tx
    .update(subscriptions)
    .set({
      status,
      suspendedAt: null,
      suspensionCause: null,
      pastDueSince: status === 'PAST_DUE' ? now : null,
      ...(newPeriod ? periodFrom(s, now, { renewal: false }) : {}),
    })
    .where(eq(subscriptions.id, s.id))
    .returning();
  await recordEvent(tx, {
    subscription: s,
    type: 'REACTIVATED',
    actor: ctx,
    fromStatus: 'SUSPENDED',
    toStatus: status,
    data: { overdueInvoices: overdue },
    note,
  });
  await auditChange(tx, ctx, s, { event: 'REACTIVATED', status }, meta);
  await notifyLifted(tx, updated!, now);
  if (!input.fromRequest) {
    await closePendingChangeRequests(tx, s.id, 'DONE_BY_OPERATOR', ['REACTIVATE'], {
      reactivate: 'LIFT_SUSPENSION',
    });
  }
  if (newPeriod) {
    await recordScheduledCycle(tx, s, updated!, now);
    await issueInvoice(
      tx,
      updated!,
      { start: updated!.currentPeriodStart, end: updated!.currentPeriodEnd },
      { actor: ctx, meta },
    );
  }
  return 'REACTIVATED';
}
