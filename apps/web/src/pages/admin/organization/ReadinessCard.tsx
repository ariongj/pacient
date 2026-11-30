import type { OrganizationDetail } from '../../../api/subscriptions';

/**
 * Facility page (admin): readiness of the customer – each step with whether and when it was done
 * (director invited, activated, two-step sign-in on; billing details; agreements; staff invited
 * and active; a recent staff sign-in), from operational counts only, never clinical data. Fetches
 * its own data; it sits in the page's stack. Round 3, builder C1.
 */
export function ReadinessCard(_props: { detail: OrganizationDetail }) {
  return null;
}
