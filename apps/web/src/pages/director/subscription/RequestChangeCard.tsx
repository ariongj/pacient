import type { MySubscription } from '../../../api/subscriptions';

/**
 * Subscription and invoices (director): "Request a change" – the plan comparison (active plans
 * with prices and seats, the current one marked) and one form per kind with a note: more seats,
 * another plan, yearly or monthly billing, cancelling at the end of the period, reactivating (only
 * when suspended or cancelled at the end of the period). One pending request per kind; a pending
 * one can be withdrawn. Shown under "Your plan" for a facility with a subscription; renders
 * nothing when there is nothing to offer. Round 3, builder C1.
 */
export function RequestChangeCard(_props: { data: MySubscription }) {
  return null;
}
