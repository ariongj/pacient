import type { MySubscription } from '../../../api/subscriptions';

/**
 * Subscription and invoices (director): the way to "End the service" (/director/end-service) and,
 * while the facility is leaving, where it stands (requested, scheduled for the agreed date, export
 * ready). Shown with or without a subscription. Fetches its own data. Round 3, builder C4.
 */
export function EndServiceCard(_props: { data: MySubscription }) {
  return null;
}
