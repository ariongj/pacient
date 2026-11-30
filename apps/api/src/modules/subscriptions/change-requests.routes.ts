import { Router } from 'express';

/**
 * Directors ask, the operator decides: requests to change a facility's subscription
 * (subscription_change_requests), and how ready a new customer is. A request never restricts
 * anything (H74); approving applies the change through the subscription logic, with its history
 * and audit, in the same transaction (H76). Round 3, builder C1.
 *
 * `changeRequestsDirectorRouter` is mounted on /subscription (authenticated, DIRECTOR of the own
 * facility only):
 *   GET  /subscription/plans – the plan comparison (active plans, prices, seats; the current one).
 *   GET  /subscription/change-requests, POST /subscription/change-requests (409 when one of that
 *        kind is pending), POST /subscription/change-requests/:id/withdraw.
 *   GET  /subscription/readiness – the "Getting started" steps of the own facility.
 *
 * `changeRequestsAdminRouter` is mounted on /admin (authenticated, ADMIN only):
 *   GET  /admin/change-requests (the queue), POST /admin/change-requests/:id/approve and /decline.
 *   GET  /admin/organizations/:facilityId/readiness – operational counts only, never clinical.
 */
export const changeRequestsDirectorRouter = Router();
export const changeRequestsAdminRouter = Router();
