import { and, count, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../../db/client.js';
import { auditLogs, users } from '../../db/schema.js';
import type { AuthContext, RequestMeta } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { paginated, toOffset, type Pagination } from '../../lib/pagination.js';

export const AuditAction = {
  LOGIN_SUCCESS: 'auth.login.success',
  LOGIN_FAILURE: 'auth.login.failure',
  LOGIN_LOCKED: 'auth.login.locked',
  LOGOUT: 'auth.logout',
  REFRESH_REUSE_DETECTED: 'auth.refresh.reuse_detected',
  ACCOUNT_ACTIVATED: 'auth.account.activated',
  PASSWORD_CHANGED: 'auth.password.changed',
  PASSWORD_RESET_REQUESTED: 'auth.password.reset_requested',
  PASSWORD_RESET_COMPLETED: 'auth.password.reset_completed',
  MFA_ENABLED: 'auth.mfa.enabled',
  MFA_DISABLED: 'auth.mfa.disabled',
  MFA_CHALLENGE_FAILED: 'auth.mfa.challenge_failed',
  MFA_RECOVERY_CODE_USED: 'auth.mfa.recovery_code_used',
  MFA_RECOVERY_CODES_REGENERATED: 'auth.mfa.recovery_codes_regenerated',

  USER_INVITED: 'user.invited',
  USER_DEACTIVATED: 'user.deactivated',
  USER_REACTIVATED: 'user.reactivated',
  USER_MFA_RESET: 'user.mfa_reset',
  FACILITY_CREATED: 'facility.created',
  FACILITY_UPDATED: 'facility.updated',

  PATIENT_REGISTERED: 'patient.registered',
  PATIENT_SEARCHED: 'patient.searched',
  PATIENT_DEMOGRAPHICS_UPDATED: 'patient.demographics.updated',
  PATIENT_RECORD_VIEWED: 'patient.record.viewed',
  PATIENT_RECORD_EXPORTED: 'patient.record.exported',
  PATIENT_RECORD_ACCESS_DENIED: 'patient.record.access_denied',
  POSSIBLE_DUPLICATE_OVERRIDDEN: 'patient.duplicate_check.overridden',
  CARE_ASSIGNED: 'care.assigned',
  CARE_ENDED: 'care.ended',
  EMERGENCY_ACCESS_GRANTED: 'care.emergency_access.granted',

  CLINICAL_ENTRY_CREATED: 'clinical.entry.created',
  CLINICAL_ENTRY_UPDATED: 'clinical.entry.updated',
  NOTE_SIGNED: 'clinical.note.signed',
  NOTE_ADDENDUM_ADDED: 'clinical.note.addendum_added',
  RESULT_ACKNOWLEDGED: 'clinical.result.acknowledged',
  RESULT_RELEASED: 'clinical.result.released',
  CORRECTION_REQUESTED: 'record.correction.requested',
  CORRECTION_RESOLVED: 'record.correction.resolved',

  APPOINTMENT_CREATED: 'appointment.created',
  APPOINTMENT_UPDATED: 'appointment.updated',

  MESSAGE_SENT: 'message.sent',
  REFERRAL_CREATED: 'referral.created',
  REFERRAL_ACCEPTED: 'referral.accepted',
  REFERRAL_DECLINED: 'referral.declined',
  REFERRAL_COMPLETED: 'referral.completed',
  REFERRAL_CANCELLED: 'referral.cancelled',
  EMERGENCY_ACCESS_REVIEWED: 'care.emergency_access.reviewed',
  ANNOUNCEMENT_PUBLISHED: 'announcement.published',
  REPORT_EXPORTED: 'report.exported',
  PHARMACY_CONTEXT_VIEWED: 'pharmacy.context.viewed',
  PRESCRIPTION_VERIFIED: 'pharmacy.prescription.verified',
  PRESCRIPTION_RETURNED: 'pharmacy.prescription.returned',
  PRESCRIPTION_DISPENSED: 'pharmacy.prescription.dispensed',
  PRESCRIPTION_RESUBMITTED: 'clinical.prescription.resubmitted',
  MEDICATION_ADMINISTERED: 'clinical.medication.administration_recorded',
  CARE_TASK_CREATED: 'care.task.created',
  CARE_TASK_UPDATED: 'care.task.updated',
  CHANNEL_CREATED: 'channel.created',
  CHANNEL_MESSAGE_POSTED: 'channel.message.posted',
  FHIR_EXPORTED: 'patient.record.fhir_exported',
  GUARDIAN_ADDED: 'guardian.added',
  GUARDIAN_REVOKED: 'guardian.revoked',
  PROXY_ACCESS_DENIED: 'guardian.access_denied',
  ENCOUNTER_CONFIDENTIALITY_CHANGED: 'clinical.encounter.confidentiality_changed',
  EMAIL_PREFERENCE_CHANGED: 'user.email_preference.changed',
  PHONE_VERIFIED: 'user.phone.verified',
  PHONE_REMOVED: 'user.phone.removed',
  LAB_ORDER_CREATED: 'lab.order.created',
  LAB_ORDER_CANCELLED: 'lab.order.cancelled',
  LAB_RESULTS_RECEIVED: 'lab.results.received',
  LAB_MESSAGE_REVIEWED: 'lab.message.reviewed',
  INTEGRATION_CLIENT_CREATED: 'integration.client.created',
  INTEGRATION_CLIENT_REVOKED: 'integration.client.revoked',
  DOCUMENT_UPLOADED: 'document.uploaded',
  DOCUMENT_REJECTED: 'document.rejected',
  DOCUMENT_VIEWED: 'document.viewed',
  DOCUMENT_SHARED: 'document.shared',
  DOCUMENT_MARKED_IN_ERROR: 'document.marked_in_error',
  CONSENT_RECORDED: 'consent.recorded',
  CONSENT_CHECK_BLOCKED: 'consent.check.blocked',
  COVER_CREATED: 'cover.created',
  COVER_CANCELLED: 'cover.cancelled',
  RESULT_ESCALATED: 'lab.result.escalated',
  PATIENT_MERGED: 'patient.merged',
  PATIENT_UNMERGED: 'patient.unmerged',
  TEMPORARY_PATIENT_REGISTERED: 'patient.temporary.registered',
  PATIENT_IDENTITY_CONFIRMED: 'patient.identity.confirmed',
  /**
   * Another facility took over a patient whose primary facility had left the service (metadata:
   * fromFacilityId and toFacilityId only). In the patient's access log.
   */
  PATIENT_TAKEN_OVER: 'patient.taken_over',
  /** A take-over refused because the date of birth did not match (metadata: a code, never the date). */
  PATIENT_TAKE_OVER_REFUSED: 'patient.take_over_refused',
  BIRTH_REGISTERED: 'birth.registered',
  CARE_UNIT_CHANGED: 'care_unit.changed',
  UNIT_STAFF_CHANGED: 'care_unit.staff_changed',
  BED_STATUS_CHANGED: 'bed.status_changed',
  PATIENT_ADMITTED: 'admission.created',
  PATIENT_TRANSFERRED: 'admission.transferred',
  PATIENT_DISCHARGED: 'admission.discharged',
  DISCHARGE_SUMMARY_SIGNED: 'admission.summary_signed',
  ED_ARRIVAL_REGISTERED: 'ed.arrival_registered',
  ED_TRIAGED: 'ed.triaged',
  ED_STATUS_CHANGED: 'ed.status_changed',
  IMAGING_ORDERED: 'imaging.ordered',
  IMAGING_STATUS_CHANGED: 'imaging.status_changed',
  IMAGING_REPORTED: 'imaging.reported',
  IMAGING_ACKNOWLEDGED: 'imaging.acknowledged',
  PARTNER_CLIENT_CREATED: 'partner.client.created',
  PARTNER_CLIENT_REVOKED: 'partner.client.revoked',
  PARTNER_API_ACCESS: 'partner.api.access',
  SURGERY_REQUESTED: 'surgery.requested',
  SURGERY_SCHEDULED: 'surgery.scheduled',
  SURGERY_STATUS_CHANGED: 'surgery.status_changed',
  SURGERY_CHECKLIST_COMPLETED: 'surgery.checklist_completed',
  OPERATION_NOTE_SIGNED: 'surgery.note_signed',
  STOCK_RECEIVED: 'stock.received',
  STOCK_ADJUSTED: 'stock.adjusted',
  STOCK_DISPENSED: 'stock.dispensed',
  STOCK_SETTINGS_CHANGED: 'stock.settings_changed',
  IMAGES_VIEWED: 'imaging.images_viewed',
  AVAILABILITY_CHANGED: 'scheduling.availability_changed',
  APPOINTMENT_SELF_BOOKED: 'appointment.self_booked',
  APPOINTMENT_REMINDER_SENT: 'appointment.reminder_sent',
  VACCINE_SCHEDULE_CHANGED: 'vaccination.schedule_changed',
  VACCINATION_REMINDER_SENT: 'vaccination.reminder_sent',
  PASSKEY_REGISTERED: 'auth.passkey.registered',
  PASSKEY_REMOVED: 'auth.passkey.removed',
  PASSKEY_LOGIN: 'auth.passkey.login',
  SESSION_REVOKED: 'auth.session.revoked',
  NEW_DEVICE_SIGN_IN: 'auth.new_device',
  SAFETY_ALERT_OVERRIDDEN: 'medication.alert_overridden',
  INTERACTION_DB_CHANGED: 'medication.interactions_changed',
  BLOOD_GROUP_RECORDED: 'blood.group_recorded',
  BLOOD_UNIT_RECEIVED: 'blood.unit_received',
  BLOOD_UNIT_DISCARDED: 'blood.unit_discarded',
  TRANSFUSION_REQUESTED: 'blood.transfusion_requested',
  TRANSFUSION_CROSSMATCHED: 'blood.crossmatched',
  BLOOD_UNIT_ISSUED: 'blood.unit_issued',
  TRANSFUSION_RECORDED: 'blood.transfusion_recorded',
  TRANSFUSION_REACTION: 'blood.transfusion_reaction',
  DIET_ORDERED: 'nutrition.diet_ordered',
  NUTRITION_SCREENED: 'nutrition.screened',
  INSURANCE_CHANGED: 'billing.insurance_changed',
  CHARGE_CREATED: 'billing.charge_created',
  CHARGE_VOIDED: 'billing.charge_voided',
  PAYMENT_RECEIVED: 'billing.payment_received',
  CLAIM_SUBMITTED: 'billing.claim_submitted',
  CLAIM_DECIDED: 'billing.claim_decided',
  EARLY_WARNING_ESCALATED: 'news.escalated',
  EARLY_WARNING_ACKNOWLEDGED: 'news.acknowledged',
  CASE_REPORT_CREATED: 'surveillance.case_created',
  CASE_REPORT_SUBMITTED: 'surveillance.case_submitted',
  CASE_REPORT_REVIEWED: 'surveillance.case_reviewed',
  VIDEO_VISIT_JOINED: 'video.joined',
  VIDEO_VISIT_ENDED: 'video.ended',
  DOSE_RULES_CHANGED: 'medication.dose_rules_changed',
  BARCODE_OVERRIDE: 'medication.barcode_override',
  WRISTBAND_PRINTED: 'patient.wristband_printed',
  DOWNTIME_STARTED: 'downtime.started',
  DOWNTIME_ENDED: 'downtime.ended',
  DOWNTIME_PACK_GENERATED: 'downtime.pack_generated',
  DOWNTIME_PACK_DOWNLOADED: 'downtime.pack_downloaded',
  AUDIT_EXPORTED: 'audit.exported',
  RETENTION_POLICY_CHANGED: 'privacy.retention_changed',
  RETENTION_RUN: 'privacy.retention_run',
  DATA_SUBJECT_REQUEST: 'privacy.request',
  LEGAL_HOLD_CHANGED: 'privacy.legal_hold',
  DEATH_CERTIFICATE_DRAFTED: 'death.drafted',
  DEATH_CERTIFICATE_SIGNED: 'death.signed',
  DEATH_CERTIFICATE_AMENDED: 'death.amended',
  DEATH_REGISTRY_ACKNOWLEDGED: 'death.registry_acknowledged',
  CERTIFICATE_ISSUED: 'certificate.issued',
  CERTIFICATE_REVOKED: 'certificate.revoked',
  CERTIFICATE_VERIFIED: 'certificate.verified',
  WAITING_LIST_ADDED: 'waiting_list.added',
  WAITING_LIST_CHANGED: 'waiting_list.changed',
  REGISTER_ENROLLED: 'register.enrolled',
  REGISTER_LEFT: 'register.left',
  CARE_PROCESS_RECORDED: 'register.care_process',
  INCIDENT_REPORTED: 'incident.reported',
  INCIDENT_UPDATED: 'incident.updated',
  INCIDENT_REVIEWERS_CHANGED: 'incident.reviewers_changed',
  DOCUMENT_VERSION_ADDED: 'document.version_added',
  PREGNANCY_BOOKED: 'pregnancy.booked',
  PREGNANCY_UPDATED: 'pregnancy.updated',
  ANTENATAL_VISIT_RECORDED: 'pregnancy.visit',
  SCREENING_INVITED: 'screening.invited',
  SCREENING_RECORDED: 'screening.recorded',
  SCREENING_OPT_OUT: 'screening.opt_out',
  EPRESCRIPTION_ISSUED: 'erx.issued',
  EPRESCRIPTION_DISPENSED: 'erx.dispensed',
  EPRESCRIPTION_CANCELLED: 'erx.cancelled',
  LICENCE_CHANGED: 'licence.changed',
  LICENCE_CHECK_FAILED: 'licence.check_failed',
  COMPLAINT_SUBMITTED: 'complaint.submitted',
  COMPLAINT_UPDATED: 'complaint.updated',
  FEEDBACK_SUBMITTED: 'feedback.submitted',
  ORGAN_DONATION_RECORDED: 'donation.recorded',
  DIRECTIVE_RECORDED: 'directive.recorded',
  DIRECTIVE_REVOKED: 'directive.revoked',
  DEATH_CERTIFICATE_WITHDRAWN: 'death.withdrawn',
  EMS_INCIDENT_CREATED: 'ems.incident_created',
  EMS_INCIDENT_UPDATED: 'ems.incident_updated',
  EMS_CARE_RECORDED: 'ems.care_recorded',
  EMS_HANDOVER: 'ems.handover',
  ISOLATION_CHANGED: 'infection.isolation',
  HAI_RECORDED: 'infection.hai',
  ANTIMICROBIAL_REQUESTED: 'infection.antimicrobial_requested',
  ANTIMICROBIAL_DECIDED: 'infection.antimicrobial_decided',
  SEPSIS_SCREENED: 'sepsis.screened',
  SEPSIS_BUNDLE_UPDATED: 'sepsis.bundle',
  ROSTER_CHANGED: 'roster.changed',
  HOME_CARE_CHANGED: 'homecare.changed',
  HOME_VISIT_RECORDED: 'homecare.visit',
  EQUIPMENT_CHANGED: 'equipment.changed',
  EQUIPMENT_EVENT: 'equipment.event',
  MONITORING_PLAN_CHANGED: 'remote.plan',
  READING_SUBMITTED: 'remote.reading',
  READING_REVIEWED: 'remote.reviewed',
  CANCER_REGISTERED: 'oncology.registered',
  CANCER_UPDATED: 'oncology.updated',
  MDT_MEETING_CHANGED: 'oncology.mdt_meeting',
  MDT_REVIEW_RECORDED: 'oncology.mdt_review',
  DIALYSIS_SCHEDULE_CHANGED: 'dialysis.schedule',
  DIALYSIS_SESSION_RECORDED: 'dialysis.session',
  INVOLUNTARY_ADMISSION_CHANGED: 'mentalhealth.involuntary',
  RESTRICTIVE_INTERVENTION_RECORDED: 'mentalhealth.restrictive',
  DONOR_CHANGED: 'donors.donor',
  DONATION_RECORDED: 'donors.donation',
  ACCESS_REVIEW_OPENED: 'access_review.opened',
  ACCESS_REVIEW_DECIDED: 'access_review.decided',
  ACCESS_REVIEW_COMPLETED: 'access_review.completed',
  TERMINOLOGY_IMPORTED: 'terminology.imported',
  TERMINOLOGY_ACTIVATED: 'terminology.activated',
  SUPPORT_TICKET_CHANGED: 'support.ticket',
  SUPPORT_ACCOUNT_ACTION: 'support.account_action',
  SPECIMEN_EVENT: 'lab.specimen',
  LAB_RESULT_ENTERED: 'lab.result_entered',
  LAB_RESULT_VALIDATED: 'lab.result_validated',
  PROM_ASSIGNED: 'prom.assigned',
  PROM_SUBMITTED: 'prom.submitted',
  PROM_REVIEWED: 'prom.reviewed',
  // Operator (platform administrator, subscriptions, terms and privacy)
  ADMIN_USER_INVITED: 'admin.user.invited',
  ADMIN_USER_UPDATED: 'admin.user.updated',
  ADMIN_USER_DISABLED: 'admin.user.disabled',
  ADMIN_USER_ENABLED: 'admin.user.enabled',
  ADMIN_USER_UNLOCKED: 'admin.user.unlocked',
  ADMIN_PASSWORD_RESET_SENT: 'admin.user.password_reset_sent',
  ADMIN_MFA_RESET: 'admin.user.mfa_reset',
  ADMIN_SESSIONS_REVOKED: 'admin.user.sessions_revoked',
  ADMIN_INVITATION_RESENT: 'admin.user.invitation_resent',
  PLAN_SAVED: 'billing.plan.saved',
  SUBSCRIPTION_CHANGED: 'billing.subscription.changed',
  INVOICE_ISSUED: 'billing.invoice.issued',
  INVOICE_PAID: 'billing.invoice.paid',
  INVOICE_VOIDED: 'billing.invoice.voided',
  PLATFORM_SETTINGS_UPDATED: 'platform.settings.updated',
  LEGAL_DOCUMENT_SAVED: 'legal.document.saved',
  LEGAL_DOCUMENT_PUBLISHED: 'legal.document.published',
  LEGAL_ACCEPTED: 'legal.accepted',
  // Operator, going live: billing documents and corrections, agreements, operations, requests.
  /** A facility's billing details (legal name, numbers, billing e-mails) were saved. */
  BILLING_PROFILE_CHANGED: 'billing.profile_changed',
  /** An invoice or credit note was e-mailed again by the administrator. */
  BILLING_INVOICE_SENT: 'billing.invoice_sent',
  /** A payment was recorded against an invoice (metadata: amount in cents). */
  BILLING_PAYMENT_RECORDED: 'billing.payment_recorded',
  BILLING_PAYMENT_REVERSED: 'billing.payment_reversed',
  BILLING_CREDIT_NOTE_ISSUED: 'billing.credit_note_issued',
  /** Accounting export downloaded (metadata: the export and its period only). */
  BILLING_EXPORTED: 'billing.exported',
  /** A director accepted the service agreement or data processing agreement for a facility. */
  LEGAL_ORGANIZATION_ACCEPTED: 'legal.organization_accepted',
  PLATFORM_TEST_EMAIL_SENT: 'platform.test_email_sent',
  PLATFORM_ALERT_RAISED: 'platform.alert_raised',
  PLATFORM_ALERT_RESOLVED: 'platform.alert_resolved',
  OPERATOR_REQUEST_CREATED: 'operator_request.created',
  OPERATOR_REQUEST_MESSAGE: 'operator_request.message',
  OPERATOR_REQUEST_STATUS_CHANGED: 'operator_request.status_changed',
  /** The password was confirmed again for a sensitive action (requireRecentAuth). */
  AUTH_REAUTHENTICATED: 'auth.reauthenticated',
  // Running customers (round 3): change requests, notices, operator data, ending a customer.
  /** A director asked to change the facility's subscription (metadata: kind and what was asked). */
  SUBSCRIPTION_CHANGE_REQUESTED: 'subscription.change_requested',
  /** The administrator approved it; the change itself is audited as billing.subscription.changed. */
  SUBSCRIPTION_CHANGE_APPROVED: 'subscription.change_approved',
  SUBSCRIPTION_CHANGE_DECLINED: 'subscription.change_declined',
  /** The director withdrew it while it was pending. */
  SUBSCRIPTION_CHANGE_WITHDRAWN: 'subscription.change_withdrawn',
  PLATFORM_NOTICE_PUBLISHED: 'platform.notice_published',
  PLATFORM_NOTICE_WITHDRAWN: 'platform.notice_withdrawn',
  /**
   * Retention removed the IP address and browser of old acceptances (ACCEPTANCE_NETWORK; metadata:
   * counts only).
   */
  PRIVACY_ACCEPTANCE_NETWORK_MINIMISED: 'privacy.acceptance_network_minimised',
  /**
   * Retention removed the subject and messages of requests to the operator resolved long ago
   * (OPERATOR_REQUESTS; metadata: counts only).
   */
  PRIVACY_OPERATOR_REQUESTS_MINIMISED: 'privacy.operator_requests_minimised',
  /** A director asked to end the service for the facility. */
  FACILITY_OFFBOARDING_REQUESTED: 'facility.offboarding_requested',
  /** The administrator set the agreed end date (and the subscription's cancellation). */
  FACILITY_OFFBOARDING_SCHEDULED: 'facility.offboarding_scheduled',
  /** A director started the facility's encrypted export. */
  FACILITY_OFFBOARDING_EXPORT_STARTED: 'facility.offboarding_export_started',
  /** The export job finished (metadata: size and hash only). */
  FACILITY_OFFBOARDING_EXPORT_READY: 'facility.offboarding_export_ready',
  /**
   * A director downloaded the export, once, as an export of the facility; each patient's access
   * log records it as EXPORT, as the FHIR export does.
   */
  FACILITY_OFFBOARDING_EXPORT_DOWNLOADED: 'facility.offboarding_export_downloaded',
  /** A director confirmed "We have our data, close our accounts". */
  FACILITY_OFFBOARDING_CONFIRMED: 'facility.offboarding_confirmed',
  /** The administrator closed it: staff accounts disabled, the facility inactive. */
  FACILITY_OFFBOARDING_CLOSED: 'facility.offboarding_closed',
  FACILITY_OFFBOARDING_WITHDRAWN: 'facility.offboarding_withdrawn',
} as const;

export type AuditActionValue = (typeof AuditAction)[keyof typeof AuditAction];

export interface AuditEvent {
  action: AuditActionValue;
  actor?: Pick<AuthContext, 'userId' | 'role' | 'facilityId'> | null;
  resourceType?: string;
  resourceId?: string | null;
  patientId?: string | null;
  outcome?: 'SUCCESS' | 'FAILURE' | 'DENIED';
  meta?: RequestMeta;
  metadata?: Record<string, unknown>;
}

/**
 * Write an audit record. Pass a transaction executor to make the audit entry atomic with the
 * change it describes: if the audit write fails the whole operation rolls back.
 */
export async function audit(event: AuditEvent, executor: Executor = db): Promise<void> {
  await executor.insert(auditLogs).values({
    action: event.action,
    actorUserId: event.actor?.userId ?? null,
    actorRole: event.actor?.role ?? null,
    actorFacilityId: event.actor?.facilityId ?? null,
    resourceType: event.resourceType ?? null,
    resourceId: event.resourceId ?? null,
    patientId: event.patientId ?? null,
    outcome: event.outcome ?? 'SUCCESS',
    ipAddress: event.meta?.ipAddress ?? null,
    userAgent: event.meta?.userAgent ?? null,
    requestId: event.meta?.requestId ?? null,
    metadata: event.metadata ?? null,
  });
}

/** For security events outside a transaction where failure to audit must not mask the response. */
export async function auditSafe(event: AuditEvent): Promise<void> {
  try {
    await audit(event);
  } catch (err) {
    logger.error({ err, action: event.action }, 'Failed to write audit log');
  }
}

export interface AuditQuery extends Pagination {
  facilityId?: string;
  actorUserId?: string;
  patientId?: string;
  action?: string;
  from?: Date;
  to?: Date;
}

export async function listAuditLogs(q: AuditQuery) {
  const filters: SQL[] = [];
  if (q.facilityId) filters.push(eq(auditLogs.actorFacilityId, q.facilityId));
  if (q.actorUserId) filters.push(eq(auditLogs.actorUserId, q.actorUserId));
  if (q.patientId) filters.push(eq(auditLogs.patientId, q.patientId));
  if (q.action) filters.push(eq(auditLogs.action, q.action));
  if (q.from) filters.push(gte(auditLogs.occurredAt, q.from));
  if (q.to) filters.push(lte(auditLogs.occurredAt, q.to));
  const where = filters.length ? and(...filters) : undefined;

  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        id: auditLogs.id,
        occurredAt: auditLogs.occurredAt,
        action: auditLogs.action,
        outcome: auditLogs.outcome,
        actorUserId: auditLogs.actorUserId,
        actorName: users.fullName,
        actorRole: auditLogs.actorRole,
        actorFacilityId: auditLogs.actorFacilityId,
        resourceType: auditLogs.resourceType,
        resourceId: auditLogs.resourceId,
        patientId: auditLogs.patientId,
        ipAddress: auditLogs.ipAddress,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(where)
      .orderBy(desc(auditLogs.occurredAt))
      .limit(toOffset(q).limit)
      .offset(toOffset(q).offset),
    db.select({ total: count() }).from(auditLogs).where(where),
  ]);
  return paginated(rows, totalRow?.total ?? 0, q);
}
