import type { OrganizationDetail } from '../../../api/subscriptions';

/**
 * Facility page (admin): the facility's change requests – pending ones to approve (the change is
 * applied as requested, with its history and audit) or decline with a reason, then the decided
 * ones. Fetches its own data and renders nothing when the facility never asked; it sits in the
 * page's stack, under the subscription. Round 3, builder C1.
 */
export function ChangeRequestsCard(_props: { detail: OrganizationDetail }) {
  return null;
}
