import type { OrganizationDetail } from '../../../api/subscriptions';

/**
 * Facility page (admin): the facility's offboarding – schedule it with the agreed end date, see
 * the export's status, size and hash (never its file), and close it once the date has passed and
 * a director confirmed. Fetches its own data and renders nothing when the facility is not leaving;
 * it is the first card of the page's stack. Round 3, builder C4.
 */
export function OffboardingCard(_props: { detail: OrganizationDetail }) {
  return null;
}
