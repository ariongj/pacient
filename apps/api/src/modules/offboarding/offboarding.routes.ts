import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';

/**
 * Ending a customer (facility_offboardings). It is about the facility's staff accounts and its
 * contract, never about health data: a facility leaving never removes a patient's record from the
 * national record, from other facilities that treat the patient, or from the patient's portal.
 * Nothing here restricts sign-in or clinical work before closing (H74); every step is audited in
 * the same transaction (H76). Round 3, builder C4.
 *
 * `offboardingRouter` is mounted on /offboarding (authenticated, DIRECTOR of the own facility):
 *   GET  /offboarding – the facility's offboarding, if any.
 *   POST /offboarding – request the end of the service (reason, wished end date);
 *        POST /offboarding/:id/withdraw.
 *   POST /offboarding/:id/export – the facility's age public key; starts the encrypted export.
 *   the single-use download of the export (valid 72 hours; only the token's hash is stored).
 *   POST /offboarding/:id/confirm – "We have our data, close our accounts".
 *
 * `offboardingAdminRouter` is mounted on /admin (authenticated, ADMIN only): the list, one
 * facility's offboarding, scheduling with the agreed end date, closing. The administrator sees the
 * export's status, size and hash only – never its file or content.
 */
export const offboardingRouter = Router();
offboardingRouter.use(authenticate, requireRole('DIRECTOR'));

export const offboardingAdminRouter = Router();
