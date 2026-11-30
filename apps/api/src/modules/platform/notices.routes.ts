import { Router } from 'express';

/**
 * Notices and maintenance windows for every user (platform_notices), published by the platform
 * administrator. Anyone sees the current ones through GET /platform/info (platform.routes.ts), in
 * their language with Albanian as the fallback, signed in or not. Publishing and withdrawing are
 * audited in the same transaction (H76). Round 3, builder C2.
 *
 * `noticesAdminRouter` is mounted on /admin/notices (authenticated, ADMIN only):
 *   GET  /admin/notices – current, upcoming and past notices.
 *   POST /admin/notices – publish (kind, tone, start, end, texts sq/sr/en; optionally e-mail the
 *        directors and the Ministry).
 *   POST /admin/notices/:id/withdraw
 */
export const noticesAdminRouter = Router();
