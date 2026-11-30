import { api } from './client';
import type { Demographics, Page, PatientListItem } from './types';

/**
 * The state of a patient's portal account as the facility's patient lists show it: whether the
 * invitation is still waiting to be accepted, and – for reception and directors only, who can
 * reset it – whether two-step sign-in is on. Nothing else about the account.
 */
export interface PortalState {
  /** null: no portal account; PENDING: invited, not yet activated. */
  portalAccount?: 'PENDING' | 'ACTIVE' | 'CLOSED' | null;
  /** Reception and directors only (null for other roles). */
  portalTwoStep?: boolean | null;
}

export type PatientWithPortal = PatientListItem & PortalState;

/**
 * A patient whose primary facility has left the service, found by the exact national ID: name
 * and date of birth only, so that the facility can take the patient into its care.
 */
export interface ClosedFacilityPatient {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

/** GET /patients: the page of the facility's own patients, plus such a match (exact ID only). */
export type PatientSearchPage<T> = Page<T> & { closedFacilityPatients?: ClosedFacilityPatient[] };

/** Details of 409 PRIMARY_FACILITY_CLOSED when registering a national ID that is taken. */
export interface ClosedFacilityConflict {
  patientId: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

/** Invites the patient – or, for an account never activated, sends a new link (`renewed`). */
export const sendPortalInvitation = (patientId: string) =>
  api<{ activationUrl?: string; renewed?: boolean }>(`/patients/${patientId}/portal-invitation`, {
    method: 'POST',
  });

/** Reception or a director, after verifying the patient's identity in person. */
export const resetPortalTwoStep = ({ patientId, reason }: { patientId: string; reason: string }) =>
  api<{ reset: true; sessionsRevoked: number }>(
    `/patients/${patientId}/portal-account/two-step-reset`,
    { method: 'POST', body: { reason } },
  );

/**
 * Takes a patient of a facility that left the service into the caller's facility's care; the
 * date of birth comes from the identity document and must match the record.
 */
export const takeOverPatient = ({
  patientId,
  dateOfBirth,
}: {
  patientId: string;
  dateOfBirth: string;
}) =>
  api<Omit<Demographics, 'primaryFacilityName'> & { hasPortalAccount: boolean }>(
    `/patients/${patientId}/take-over`,
    { method: 'POST', body: { dateOfBirth } },
  );

/** Emergency (break-glass) access by a doctor, with a clinical reason; it ends after 4 hours. */
export const requestEmergencyAccess = ({
  patientId,
  reason,
}: {
  patientId: string;
  reason: string;
}) =>
  api<{ id: string; expiresAt: string }>(`/patients/${patientId}/emergency-access`, {
    method: 'POST',
    body: { reason },
  });
