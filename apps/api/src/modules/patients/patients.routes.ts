import { Router, type Request } from 'express';
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';
import { isProd } from '../../config/env.js';
import { db, type Executor } from '../../db/client.js';
import {
  auditLogs,
  bloodTypeEnum,
  CARE_TEAM_ROLES,
  careAssignments,
  emergencyAccessGrants,
  facilities,
  patients,
  sexEnum,
  users,
  type Patient,
} from '../../db/schema.js';
import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  tooManyRequests,
} from '../../lib/errors.js';
import { parse, requestMeta, requireAuth, type AuthContext } from '../../lib/http.js';
import { paginated, PaginationSchema, toOffset } from '../../lib/pagination.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import {
  assertDemographicsAccess,
  assertNotMerged,
  emergencyAccessCovers,
  facilityIsInactive,
  getPatientOrThrow,
  hasActiveCareAssignment,
} from '../access/policy.js';
import { hasSecondFactor, revokeSessions } from '../admin/users.service.js';
import { audit, AuditAction } from '../audit/audit.service.js';
import { createInvitedUser, renewInvitation } from '../auth/invitations.js';
import {
  notifyFacilityRole,
  notifyPatient,
  notifyUsers,
} from '../notifications/notifications.service.js';
import { resetSecondFactors } from '../support/support.service.js';

export const EMERGENCY_ACCESS_HOURS = 4;

const NationalId = z
  .string()
  .trim()
  .regex(/^[0-9]{10}$/, 'National ID must be exactly 10 digits');

const ContactFields = {
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().email().max(254).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  municipality: z.string().trim().max(100).optional().nullable(),
  emergencyContactName: z.string().trim().max(200).optional().nullable(),
  emergencyContactPhone: z.string().trim().max(40).optional().nullable(),
};

export const ContactPatchSchema = z.object(ContactFields);

const RegisterSchema = z.object({
  nationalId: NationalId,
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: z
    .string()
    .date()
    .refine((d) => new Date(d) <= new Date(), 'Date of birth cannot be in the future'),
  sex: z.enum(sexEnum.enumValues),
  bloodType: z.enum(bloodTypeEnum.enumValues).optional(),
  ...ContactFields,
  createPortalAccount: z.boolean().default(false),
  /** Set after a registrar has reviewed possible duplicates and confirmed this is a new person. */
  confirmedNotDuplicate: z.boolean().default(false),
});

const DemographicsPatch = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    bloodType: z.enum(bloodTypeEnum.enumValues),
    ...ContactFields,
  })
  .partial();

const ListQuery = PaginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  /** DOCTOR only: `mine` = patients in my care (default), `facility` = registered at my facility. */
  scope: z.enum(['mine', 'facility']).default('mine'),
});

const IdParam = z.object({ id: z.string().uuid() });
const CareTeamBody = z.object({ doctorId: z.string().uuid().optional() });
const CareTeamParams = z.object({ id: z.string().uuid(), doctorId: z.string().uuid() });
const EmergencyBody = z.object({ reason: z.string().trim().min(10).max(1000) });
const ReasonBody = z.object({
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
});
const TakeOverBody = z.object({
  /** As written on the patient's identity document: must match the record exactly. */
  dateOfBirth: z.string().date(),
});

/** Wrong dates of birth one person may give for one patient within TAKE_OVER_WINDOW_HOURS. */
export const TAKE_OVER_MAX_FAILURES = 3;
const TAKE_OVER_WINDOW_HOURS = 24;

/** Roles that verify a patient's identity in person and may reset their two-step sign-in. */
const IDENTITY_DESK = ['DIRECTOR', 'RECEPTION'] as const;

const listColumns = {
  id: patients.id,
  nationalId: patients.nationalId,
  firstName: patients.firstName,
  lastName: patients.lastName,
  dateOfBirth: patients.dateOfBirth,
  sex: patients.sex,
  primaryFacilityId: patients.primaryFacilityId,
  hasPortalAccount: sql<boolean>`${patients.userId} IS NOT NULL`,
  /**
   * PENDING until the patient activates the portal account (the invitation can be renewed);
   * CLOSED when the account was disabled (e.g. by a death registration): no portal action applies.
   */
  portalAccount: sql<
    'PENDING' | 'ACTIVE' | 'CLOSED' | null
  >`(SELECT CASE WHEN NOT ${users.isActive} THEN 'CLOSED' WHEN ${users.passwordHash} IS NULL THEN 'PENDING' ELSE 'ACTIVE' END FROM ${users} WHERE ${users.id} = ${patients.userId})`,
  /** NEWBORN / UNIDENTIFIED while the national ID is a temporary number (TMP…). */
  temporaryIdentity: patients.temporaryIdentity,
};

/**
 * Whether two-step sign-in is on for the patient's portal account – only for the desk that can
 * reset it (null for everyone else): account state, never anything clinical.
 */
const portalTwoStepFor = (role: string) =>
  (IDENTITY_DESK as readonly string[]).includes(role)
    ? sql<boolean>`coalesce((SELECT ${users.mfaEnabledAt} IS NOT NULL AND ${users.isActive} FROM ${users} WHERE ${users.id} = ${patients.userId}), false)`
    : sql<null>`NULL`;

/** Correlated subquery: is the patient in the given doctor's active care? */
const inCareOf = (doctorId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(careAssignments)
      .where(
        and(
          eq(careAssignments.patientId, patients.id),
          eq(careAssignments.doctorId, doctorId),
          isNull(careAssignments.endedAt),
        ),
      ),
  ) as SQL<boolean>;

/**
 * A patient whose primary facility is inactive (it left the service) and whom the caller's own,
 * active facility could take into care: name and date of birth only, as the registration's
 * duplicate check shows. Looked up by the exact national ID only, so no partial or name search
 * ever discloses another facility's patients. Null for staff of an inactive facility.
 */
async function closedFacilityPatient(ctx: AuthContext, nationalId: string) {
  if (!ctx.facilityId || (await facilityIsInactive(ctx.facilityId))) return null;
  const [row] = await db
    .select({
      id: patients.id,
      firstName: patients.firstName,
      lastName: patients.lastName,
      dateOfBirth: patients.dateOfBirth,
    })
    .from(patients)
    .innerJoin(facilities, eq(facilities.id, patients.primaryFacilityId))
    .where(
      and(
        eq(patients.nationalId, nationalId),
        isNull(patients.mergedIntoId),
        isNull(patients.temporaryIdentity),
        eq(facilities.isActive, false),
        ne(patients.primaryFacilityId, ctx.facilityId),
      ),
    );
  return row ?? null;
}

/** Wrong dates of birth this person gave for this patient's take-over in the recent window. */
async function recentTakeOverFailures(executor: Executor, userId: string, patientId: string) {
  const [row] = await executor
    .select({ n: count() })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.patientId, patientId),
        eq(auditLogs.actorUserId, userId),
        eq(auditLogs.action, AuditAction.PATIENT_TAKE_OVER_REFUSED),
        gt(auditLogs.occurredAt, new Date(Date.now() - TAKE_OVER_WINDOW_HOURS * 3_600_000)),
      ),
    );
  return row?.n ?? 0;
}

export const patientsRouter = Router();
patientsRouter.use(authenticate);

/* ---------------------------------------------- list / search -------------------------------- */

patientsRouter.get(
  '/',
  requireRole('DOCTOR', 'NURSE', 'DIRECTOR', 'RECEPTION'),
  async (req, res) => {
    const ctx = requireAuth(req);
    const q = parse(ListQuery, req.query);
    const filters: SQL[] = [];

    const searchFilter = q.search
      ? or(
          ilike(patients.firstName, `%${q.search}%`),
          ilike(patients.lastName, `%${q.search}%`),
          ilike(sql`${patients.firstName} || ' ' || ${patients.lastName}`, `%${q.search}%`),
          eq(patients.nationalId, q.search),
          // Temporary numbers (TMP…) are often read off a wristband: allow a prefix search.
          /^tmp\d{0,10}$/i.test(q.search)
            ? ilike(patients.nationalId, `${q.search.toUpperCase()}%`)
            : undefined,
        )!
      : undefined;

    // Merged duplicates are closed records: they never appear in lists or searches.
    filters.push(isNull(patients.mergedIntoId));
    if ((ctx.role === 'DOCTOR' || ctx.role === 'NURSE') && q.scope === 'mine') {
      filters.push(inCareOf(ctx.userId));
      if (searchFilter) filters.push(searchFilter);
    } else {
      // Search never crosses the facility boundary: an identity match elsewhere must not disclose
      // that a person is a patient of another institution.
      filters.push(eq(patients.primaryFacilityId, ctx.facilityId!));
      if (searchFilter) filters.push(searchFilter);
    }

    const where = and(...filters);
    const inCare =
      ctx.role === 'DOCTOR' || ctx.role === 'NURSE' ? inCareOf(ctx.userId) : sql<boolean>`false`;

    const [rows, [total]] = await Promise.all([
      db
        .select({ ...listColumns, portalTwoStep: portalTwoStepFor(ctx.role), inMyCare: inCare })
        .from(patients)
        .where(where)
        .orderBy(asc(patients.lastName), asc(patients.firstName))
        .limit(toOffset(q).limit)
        .offset(toOffset(q).offset),
      db.select({ total: count() }).from(patients).where(where),
    ]);
    // The one exception to the facility boundary: a patient whose facility left the service has
    // nobody left to refer them, so the exact national ID (read off the identity document) shows
    // them for a take-over – in any list scope, since it is a look-up, not a list.
    const closed =
      q.search && /^\d{10}$/.test(q.search) ? await closedFacilityPatient(ctx, q.search) : null;

    if (q.search) {
      await audit({
        action: AuditAction.PATIENT_SEARCHED,
        actor: ctx,
        meta: requestMeta(req),
        // Showing another facility's patient is in that patient's access log.
        ...(closed ? { resourceType: 'patient', resourceId: closed.id, patientId: closed.id } : {}),
        metadata: {
          scope: q.scope,
          resultCount: total?.total ?? 0,
          ...(closed ? { closedFacilityMatch: true } : {}),
        },
      });
    }
    res.json({
      ...paginated(rows, total?.total ?? 0, q),
      closedFacilityPatients: closed ? [closed] : [],
    });
  },
);

/* ---------------------------------------------- registration --------------------------------- */

patientsRouter.post('/', requireRole('DOCTOR', 'DIRECTOR', 'RECEPTION'), async (req, res) => {
  const ctx = requireAuth(req);
  const { createPortalAccount, confirmedNotDuplicate, ...input } = parse(RegisterSchema, req.body);
  if (createPortalAccount && !input.email) {
    throw badRequest('An email address is required to create a portal account');
  }

  const [existing] = await db
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.nationalId, input.nationalId));
  if (existing) {
    // A patient of a facility that left the service is not registered twice: the registration
    // page offers the take-over (with the date of birth) instead of a dead end.
    const closed = await closedFacilityPatient(ctx, input.nationalId);
    if (closed) {
      await audit({
        action: AuditAction.PATIENT_SEARCHED,
        actor: ctx,
        resourceType: 'patient',
        resourceId: closed.id,
        patientId: closed.id,
        meta: requestMeta(req),
        metadata: { via: 'REGISTRATION', closedFacilityMatch: true },
      });
      throw new HttpError(
        409,
        'PRIMARY_FACILITY_CLOSED',
        'This patient is registered at a facility that has left the service. Take the patient into your facility’s care instead.',
        {
          patientId: closed.id,
          firstName: closed.firstName,
          lastName: closed.lastName,
          dateOfBirth: closed.dateOfBirth,
        },
      );
    }
    throw conflict('A patient with this national ID is already registered');
  }

  // Similar records are flagged for human review, never merged automatically.
  const possibleDuplicates = await db
    .select({
      id: patients.id,
      firstName: patients.firstName,
      lastName: patients.lastName,
      dateOfBirth: patients.dateOfBirth,
    })
    .from(patients)
    .where(
      and(
        eq(patients.primaryFacilityId, ctx.facilityId!),
        isNull(patients.mergedIntoId),
        eq(patients.dateOfBirth, input.dateOfBirth),
        sql`lower(${patients.lastName}) = ${input.lastName.toLowerCase()}`,
        sql`lower(${patients.firstName}) = ${input.firstName.toLowerCase()}`,
      ),
    )
    .limit(5);
  if (possibleDuplicates.length && !confirmedNotDuplicate) {
    throw new HttpError(
      409,
      'POSSIBLE_DUPLICATE',
      'A patient with the same name and date of birth exists. Review before registering.',
      possibleDuplicates,
    );
  }

  const result = await db.transaction(async (tx) => {
    let userId: string | null = null;
    let activationUrl: string | undefined;
    if (createPortalAccount) {
      const invited = await createInvitedUser(
        tx,
        {
          email: input.email!,
          fullName: `${input.firstName} ${input.lastName}`,
          role: 'PATIENT',
          facilityId: null,
        },
        ctx.userId,
      );
      userId = invited.user.id;
      activationUrl = invited.activationUrl;
    }

    const [patient] = await tx
      .insert(patients)
      .values({ ...input, userId, primaryFacilityId: ctx.facilityId! })
      .returning();

    if (ctx.role === 'DOCTOR') {
      await tx
        .insert(careAssignments)
        .values({ patientId: patient!.id, doctorId: ctx.userId, assignedById: ctx.userId });
    }
    await audit(
      {
        action: AuditAction.PATIENT_REGISTERED,
        actor: ctx,
        resourceType: 'patient',
        resourceId: patient!.id,
        patientId: patient!.id,
        meta: requestMeta(req),
        metadata: { portalAccount: createPortalAccount },
      },
      tx,
    );
    if (possibleDuplicates.length) {
      await audit(
        {
          action: AuditAction.POSSIBLE_DUPLICATE_OVERRIDDEN,
          actor: ctx,
          resourceType: 'patient',
          resourceId: patient!.id,
          patientId: patient!.id,
          meta: requestMeta(req),
          metadata: { candidates: possibleDuplicates.map((d) => d.id) },
        },
        tx,
      );
    }
    return { patient: patient!, activationUrl };
  });

  res.status(201).json(result);
});

/* ---------------------------------------------- take-over ------------------------------------ */

/**
 * Takes a patient whose primary facility is inactive (it left the service) into the caller's
 * facility's care: from then on the patient is one of the facility's own – care team, records,
 * online booking. Staff of an active facility do it after checking the identity document; the
 * date of birth must match the record exactly. A wrong one is refused and audited, and counted per
 * person and patient: after three within 24 hours that person waits. A patient of an active
 * facility is never taken over (records cross facilities through a referral), nor a merged or
 * temporary record. In one transaction, with the patient's row locked so that two facilities
 * cannot both take the patient over: the primary facility changes, the take-over is audited (and
 * so in the patient's access log) and the patient is told, without any clinical detail.
 */
patientsRouter.post(
  '/:id/take-over',
  requireRole('RECEPTION', 'NURSE', 'DOCTOR', 'DIRECTOR'),
  async (req, res) => {
    const ctx = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { dateOfBirth } = parse(TakeOverBody, req.body ?? {});
    const meta = requestMeta(req);
    const toFacilityId = ctx.facilityId;
    if (!toFacilityId) throw forbidden();

    const outcome = await db.transaction(async (tx) => {
      const [patient] = await tx.select().from(patients).where(eq(patients.id, id)).for('update');
      if (!patient) throw notFound('Patient not found');
      // Counted under the patient's lock, so guesses sent at the same moment are taken one by one.
      const failures = await recentTakeOverFailures(tx, ctx.userId, id);
      if (failures >= TAKE_OVER_MAX_FAILURES) return { kind: 'locked' } as const;
      assertNotMerged(patient);
      if (patient.primaryFacilityId === toFacilityId) {
        throw conflict('This patient is already registered at your facility');
      }
      // Shared locks: neither facility is closed or reopened while the patient moves.
      const involved = await tx
        .select({ id: facilities.id, name: facilities.name, isActive: facilities.isActive })
        .from(facilities)
        .where(inArray(facilities.id, [patient.primaryFacilityId, toFacilityId]))
        .for('share');
      const from = involved.find((f) => f.id === patient.primaryFacilityId);
      const to = involved.find((f) => f.id === toFacilityId);
      if (!to?.isActive) {
        throw forbidden('Only staff of an active facility can take a patient into care');
      }
      // Checked before the date of birth, so it can never be tried on another facility's patient.
      if (from?.isActive !== false) {
        throw forbidden(
          'This patient is registered at another facility. Records are shared through a referral.',
        );
      }
      if (patient.temporaryIdentity) {
        throw conflict('A record with a temporary number cannot be taken over');
      }
      if (patient.dateOfBirth !== dateOfBirth) {
        // Committed with the refusal (never the date given), so the next attempt counts it.
        await audit(
          {
            action: AuditAction.PATIENT_TAKE_OVER_REFUSED,
            actor: ctx,
            outcome: 'DENIED',
            resourceType: 'patient',
            resourceId: id,
            patientId: id,
            meta,
            metadata: { refused: 'DATE_OF_BIRTH_MISMATCH' },
          },
          tx,
        );
        return { kind: 'mismatch', attemptsLeft: TAKE_OVER_MAX_FAILURES - failures - 1 } as const;
      }

      const [moved] = await tx
        .update(patients)
        .set({ primaryFacilityId: toFacilityId })
        .where(eq(patients.id, id))
        .returning();
      await audit(
        {
          action: AuditAction.PATIENT_TAKEN_OVER,
          actor: ctx,
          resourceType: 'patient',
          resourceId: id,
          patientId: id,
          meta,
          metadata: { fromFacilityId: patient.primaryFacilityId, toFacilityId },
        },
        tx,
      );
      await notifyPatient(
        id,
        {
          type: 'registration',
          title:
            'Your registration facility is now {facility}: your previous facility has left the Pacient service',
          vars: { facility: to.name },
          link: '/portal/access-log',
          important: true,
        },
        tx,
      );
      return { kind: 'taken', patient: moved! } as const;
    });

    if (outcome.kind === 'locked') {
      throw tooManyRequests(
        'Too many wrong dates of birth for this patient. Try again in 24 hours.',
      );
    }
    if (outcome.kind === 'mismatch') {
      throw new HttpError(
        403,
        'DATE_OF_BIRTH_MISMATCH',
        'The date of birth does not match this patient’s record. Check the identity document.',
        { attemptsLeft: outcome.attemptsLeft },
      );
    }
    const { userId, ...rest } = outcome.patient;
    res.json({ ...rest, hasPortalAccount: Boolean(userId) });
  },
);

/* ---------------------------------------------- demographics --------------------------------- */

patientsRouter.get('/:id', async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  // A merged duplicate is still shown (with mergedIntoId) so the interface can redirect.
  const patient = await assertDemographicsAccess(ctx, id, { allowMerged: true });
  const inMyCare =
    ctx.role === 'DOCTOR' || ctx.role === 'NURSE'
      ? await hasActiveCareAssignment(ctx.userId, id)
      : false;
  const [facility] = await db
    .select({ name: facilities.name })
    .from(facilities)
    .where(eq(facilities.id, patient.primaryFacilityId));
  const { userId, ...rest } = patient;
  res.json({
    ...rest,
    primaryFacilityName: facility?.name ?? null,
    hasPortalAccount: Boolean(userId),
    inMyCare,
  });
});

patientsRouter.patch(
  '/:id',
  requireRole('DOCTOR', 'NURSE', 'DIRECTOR', 'RECEPTION'),
  async (req, res) => {
    const ctx = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const patch = parse(DemographicsPatch, req.body);
    await assertDemographicsAccess(ctx, id);
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(patients).set(patch).where(eq(patients.id, id)).returning();
      await audit(
        {
          action: AuditAction.PATIENT_DEMOGRAPHICS_UPDATED,
          actor: ctx,
          resourceType: 'patient',
          resourceId: id,
          patientId: id,
          meta: requestMeta(req),
          metadata: { fields: Object.keys(patch) },
        },
        tx,
      );
      return row!;
    });
    const { userId, ...rest } = updated;
    res.json({ ...rest, hasPortalAccount: Boolean(userId) });
  },
);

/**
 * Invites the patient to the portal – or, when the account the patient was invited to was never
 * activated (e.g. the 72-hour link expired), sends a new link: earlier links stop working. The
 * staff member verifies the patient's identity; the link goes to the e-mail address on file.
 */
patientsRouter.post(
  '/:id/portal-invitation',
  requireRole('DOCTOR', 'NURSE', 'DIRECTOR', 'RECEPTION'),
  async (req, res) => {
    const ctx = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const patient = await assertDemographicsAccess(ctx, id);
    if (patient.userId) {
      // A new link (possibly to a corrected address) needs the in-person identity check that
      // reception and directors do; clinicians can send only the first invitation.
      if (!(IDENTITY_DESK as readonly string[]).includes(ctx.role)) {
        throw forbidden(
          'The invitation is sent again by reception or a director, who verify the patient’s identity in person',
        );
      }
      res.status(201).json(await renewPortalInvitation(req, ctx, patient));
      return;
    }
    if (!patient.email) throw badRequest('Add an email address to the patient before inviting');

    const activationUrl = await db.transaction(async (tx) => {
      const invited = await createInvitedUser(
        tx,
        {
          email: patient.email!,
          fullName: `${patient.firstName} ${patient.lastName}`,
          role: 'PATIENT',
          facilityId: null,
        },
        ctx.userId,
      );
      await tx.update(patients).set({ userId: invited.user.id }).where(eq(patients.id, id));
      await audit(
        {
          action: AuditAction.USER_INVITED,
          actor: ctx,
          resourceType: 'user',
          resourceId: invited.user.id,
          patientId: id,
          meta: requestMeta(req),
          metadata: { role: 'PATIENT' },
        },
        tx,
      );
      return invited.activationUrl;
    });
    res.status(201).json({ activationUrl });
  },
);

/** A new activation link for the patient's portal account that was never activated. */
async function renewPortalInvitation(
  req: Request,
  ctx: AuthContext,
  patient: Pick<Patient, 'id' | 'userId' | 'email'>,
) {
  const userId = patient.userId!;
  const result = await db.transaction(async (tx) => {
    // Locked, so an activation at the same moment cannot be followed by a fresh link.
    const [account] = await tx
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        locale: users.locale,
        isActive: users.isActive,
        activated: sql<boolean>`${users.passwordHash} IS NOT NULL`,
      })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!account || account.activated) {
      throw conflict('This patient already has a portal account');
    }
    // Closed accounts (e.g. by a death registration) are not reopened by an invitation.
    if (!account.isActive) throw conflict('This patient’s portal account is closed');
    if (!patient.email) throw badRequest('Add an email address to the patient before inviting');
    // The link goes to the address on file, which staff may just have corrected: the account
    // was never activated, so its address has only ever received invitations.
    const email = patient.email.toLowerCase();
    const emailChanged = email !== account.email.toLowerCase();
    if (emailChanged) {
      const [taken] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(sql`lower(${users.email}) = ${email}`, ne(users.id, userId)));
      if (taken) throw conflict('An account with this e-mail address already exists');
      await tx.update(users).set({ email }).where(eq(users.id, userId));
    }
    const url = await renewInvitation(tx, { ...account, email }, ctx.userId);
    await audit(
      {
        action: AuditAction.USER_INVITED,
        actor: ctx,
        resourceType: 'user',
        resourceId: userId,
        patientId: patient.id,
        meta: requestMeta(req),
        metadata: { role: 'PATIENT', renewed: true, ...(emailChanged ? { emailChanged } : {}) },
      },
      tx,
    );
    return url;
  });
  // Outside production the link is shown, as for a first invitation.
  return { activationUrl: isProd ? undefined : result, renewed: true };
}

/**
 * Resets the two-step sign-in of the patient's portal account (lost phone and recovery codes):
 * reception and directors of the patient's facility, who verify the patient's identity in person,
 * with a reason. As the administrator's reset does for staff, it removes every second factor (the
 * patient sets it up again at the next sign-in), signs the patient out everywhere and tells them –
 * audited in the same transaction.
 */
patientsRouter.post(
  '/:id/portal-account/two-step-reset',
  requireRole(...IDENTITY_DESK),
  async (req, res) => {
    const ctx = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { reason } = parse(ReasonBody, req.body ?? {});
    const patient = await assertDemographicsAccess(ctx, id);
    if (!patient.userId) throw conflict('This patient has no portal account');
    const userId = patient.userId;
    const [account] = await db
      .select({ isActive: users.isActive })
      .from(users)
      .where(eq(users.id, userId));
    // A closed account (e.g. by a death registration) is not touched, as for a new invitation.
    if (!account?.isActive) throw conflict('This patient’s portal account is closed');
    if (!(await hasSecondFactor(userId))) {
      throw conflict('Two-step sign-in is not set up for this account');
    }
    const sessionsRevoked = await db.transaction(async (tx) => {
      await resetSecondFactors(tx, userId);
      const sessions = await revokeSessions(tx, userId);
      await notifyUsers(
        [userId],
        {
          type: 'security',
          title: 'Your two-step sign-in was reset by your facility',
          link: '/account/security',
          important: true,
        },
        tx,
      );
      await audit(
        {
          action: AuditAction.USER_MFA_RESET,
          actor: ctx,
          resourceType: 'user',
          resourceId: userId,
          patientId: id,
          meta: requestMeta(req),
          metadata: { reason, sessionsRevoked: sessions },
        },
        tx,
      );
      return sessions;
    });
    res.json({ reset: true, sessionsRevoked });
  },
);

/* ---------------------------------------------- care team ------------------------------------ */

patientsRouter.get('/:id/care-team', async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  await assertDemographicsAccess(ctx, id);
  const rows = await db
    .select({
      doctorId: users.id,
      fullName: users.fullName,
      role: users.role,
      specialty: users.specialty,
      facilityId: users.facilityId,
      startedAt: careAssignments.startedAt,
    })
    .from(careAssignments)
    .innerJoin(users, eq(users.id, careAssignments.doctorId))
    .where(and(eq(careAssignments.patientId, id), isNull(careAssignments.endedAt)))
    .orderBy(asc(users.fullName));
  res.json({ items: rows });
});

/**
 * Add a doctor to the care team.
 *  - A DOCTOR may add themself for patients registered at their own facility.
 *  - A DIRECTOR may assign any active doctor of their facility to a patient of their facility.
 */
/**
 * Add a clinician (doctor or nurse) to the care team.
 *  - Doctors and nurses may add themselves for patients registered at their own facility.
 *  - A director may assign any active doctor or nurse of their facility.
 */
patientsRouter.post(
  '/:id/care-team',
  requireRole('DOCTOR', 'NURSE', 'DIRECTOR'),
  async (req, res) => {
    const ctx = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const body = parse(CareTeamBody, req.body ?? {});
    const patient = await getPatientOrThrow(id);
    assertNotMerged(patient);
    if (patient.primaryFacilityId !== ctx.facilityId) {
      throw forbidden('Patients from other facilities can only be shared through a referral');
    }

    const selfService = ctx.role === 'DOCTOR' || ctx.role === 'NURSE';
    const memberId = selfService ? ctx.userId : body.doctorId;
    if (!memberId) throw badRequest('doctorId (the clinician to assign) is required');
    if (selfService && body.doctorId && body.doctorId !== ctx.userId) {
      throw forbidden('Clinicians can only add themselves to a care team');
    }
    const [member] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(
        and(
          eq(users.id, memberId),
          inArray(users.role, [...CARE_TEAM_ROLES]),
          eq(users.facilityId, ctx.facilityId!),
          eq(users.isActive, true),
        ),
      );
    if (!member) throw badRequest('Doctor or nurse not found in your facility');
    if (await hasActiveCareAssignment(memberId, id)) {
      throw conflict('Already part of the care team');
    }

    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(careAssignments)
        .values({ patientId: id, doctorId: memberId, assignedById: ctx.userId })
        .returning();
      await audit(
        {
          action: AuditAction.CARE_ASSIGNED,
          actor: ctx,
          resourceType: 'care_assignment',
          resourceId: row!.id,
          patientId: id,
          meta: requestMeta(req),
          metadata: { memberId, memberRole: member.role },
        },
        tx,
      );
    });
    res.status(201).json({ patientId: id, doctorId: memberId, role: member.role });
  },
);

patientsRouter.delete(
  '/:id/care-team/:doctorId',
  requireRole('DOCTOR', 'NURSE', 'DIRECTOR'),
  async (req, res) => {
    const ctx = requireAuth(req);
    const { id, doctorId } = parse(CareTeamParams, req.params);
    const patient = await getPatientOrThrow(id);
    assertNotMerged(patient);
    if ((ctx.role === 'DOCTOR' || ctx.role === 'NURSE') && doctorId !== ctx.userId) {
      throw forbidden();
    }
    if (ctx.role === 'DIRECTOR' && patient.primaryFacilityId !== ctx.facilityId) throw forbidden();

    const ended = await db.transaction(async (tx) => {
      const rows = await tx
        .update(careAssignments)
        .set({ endedAt: new Date() })
        .where(
          and(
            eq(careAssignments.patientId, id),
            eq(careAssignments.doctorId, doctorId),
            isNull(careAssignments.endedAt),
          ),
        )
        .returning({ id: careAssignments.id });
      if (rows.length) {
        await audit(
          {
            action: AuditAction.CARE_ENDED,
            actor: ctx,
            resourceType: 'care_assignment',
            resourceId: rows[0]!.id,
            patientId: id,
            meta: requestMeta(req),
            metadata: { doctorId },
          },
          tx,
        );
      }
      return rows.length;
    });
    if (!ended) throw notFound('No active care assignment');
    res.status(204).end();
  },
);

/* ---------------------------------------------- break-glass ---------------------------------- */

/**
 * Emergency ("break-glass") access: a doctor can open any record in an emergency, but must state a
 * reason, access expires automatically, and the event is flagged in the audit trail for review by
 * the facility director and visible to the patient.
 */
patientsRouter.post('/:id/emergency-access', requireRole('DOCTOR'), async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  const { reason } = parse(EmergencyBody, req.body);
  const patient = await getPatientOrThrow(id);
  assertNotMerged(patient);
  // Break-glass is for urgent care inside the institution and never crosses tenant boundaries –
  // except for a patient whose primary facility is inactive: a facility leaving the service must
  // not leave its patients without emergency access (H77).
  if (!(await emergencyAccessCovers(ctx, patient))) {
    throw forbidden('Emergency access is limited to patients of your facility');
  }
  const expiresAt = new Date(Date.now() + EMERGENCY_ACCESS_HOURS * 3_600_000);
  const grant = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(emergencyAccessGrants)
      .values({ patientId: id, doctorId: ctx.userId, reason, expiresAt })
      .returning();
    await audit(
      {
        action: AuditAction.EMERGENCY_ACCESS_GRANTED,
        actor: ctx,
        resourceType: 'emergency_access',
        resourceId: row!.id,
        patientId: id,
        meta: requestMeta(req),
        metadata: { reason, expiresAt: expiresAt.toISOString() },
      },
      tx,
    );
    // Directors are alerted so every break-glass event gets a retrospective review.
    await notifyFacilityRole(
      ctx.facilityId!,
      ['DIRECTOR'],
      {
        type: 'emergency_access',
        title: 'Emergency access used – review required',
        important: true,
        link: '/director/emergency-access',
      },
      tx,
    );
    return row!;
  });
  res.status(201).json({ id: grant.id, expiresAt: grant.expiresAt });
});
