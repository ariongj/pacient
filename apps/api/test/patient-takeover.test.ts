import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { auditLogs, emailOutbox, facilities, notifications, patients } from '../src/db/schema.js';
import { tr } from '../src/i18n/index.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import { todayInKosovo } from '../src/modules/offboarding/offboarding.service.js';
import { addDays, localDate, zonedToUtc } from '../src/modules/scheduling/time.js';
import {
  api,
  bearer,
  createFacility,
  createPatient,
  createUser,
  login,
  reauthHeader,
} from './helpers.js';

/**
 * Taking over a patient whose primary facility has left the service (H77): another, active
 * facility finds the patient by exact national ID, confirms the date of birth and takes the
 * patient into its care – audited and told to the patient in the same transaction. Until then a
 * doctor can still use emergency access. Partial searches never reveal another facility's
 * patients, and a patient of an active facility is never taken over. Every scenario has
 * facilities of its own.
 */

const TOLD =
  'Your registration facility is now {facility}: your previous facility has left the Pacient service';

type Account = { id: string; email: string; token: string };
let admin: Account;
let ministry: Account;

async function account(
  role: 'ADMIN' | 'MINISTRY' | 'DIRECTOR' | 'DOCTOR' | 'NURSE' | 'RECEPTION' | 'PATIENT',
  facilityId: string | null,
) {
  const u = await createUser(role, facilityId);
  return { id: u.id, email: u.email, token: await login(u.email) };
}

/** An active facility with the staff who may take a patient over. */
async function facilityWithStaff() {
  const facility = await createFacility();
  return {
    facility,
    reception: await account('RECEPTION', facility.id),
    doctor: await account('DOCTOR', facility.id),
    nurse: await account('NURSE', facility.id),
    director: await account('DIRECTOR', facility.id),
  };
}

/** A patient (with a portal account) of a facility that is then marked inactive directly. */
async function patientOfClosedFacility(dateOfBirth = '1990-01-01') {
  const facility = await createFacility();
  const portal = await account('PATIENT', null);
  const patient = await createPatient(facility.id, { userId: portal.id });
  await db.update(patients).set({ dateOfBirth }).where(eq(patients.id, patient.id));
  await db.update(facilities).set({ isActive: false }).where(eq(facilities.id, facility.id));
  return { facility, portal, patient: { ...patient, dateOfBirth } };
}

/** Ends the service for a facility through the whole offboarding flow and closes it. */
async function closeThroughOffboarding(directorToken: string) {
  const asked = await api()
    .post('/api/v1/offboarding')
    .set(bearer(directorToken))
    .send({ reason: 'We merge with the regional hospital.' });
  expect(asked.status).toBe(201);
  const id = asked.body.id as string;
  const scheduled = await api()
    .post(`/api/v1/admin/offboardings/${id}/schedule`)
    .set(bearer(admin.token))
    .send({
      agreedEndAt: addDays(todayInKosovo(), -1),
      note: 'Agreed in the contract, clause 12.',
    });
  expect(scheduled.status).toBe(200);
  const confirmed = await api()
    .post(`/api/v1/offboarding/${id}/confirm`)
    .set(bearer(directorToken))
    .set('X-Reauth-Password', reauthHeader());
  expect(confirmed.status).toBe(200);
  const closed = await api()
    .post(`/api/v1/admin/offboardings/${id}/close`)
    .set(bearer(admin.token))
    .set('X-Reauth-Password', reauthHeader());
  expect(closed.status).toBe(200);
}

const search = (token: string, term: string, scope = 'facility') =>
  api()
    .get(`/api/v1/patients?scope=${scope}&search=${encodeURIComponent(term)}`)
    .set(bearer(token));
const takeOver = (token: string, patientId: string, dateOfBirth: string) =>
  api().post(`/api/v1/patients/${patientId}/take-over`).set(bearer(token)).send({ dateOfBirth });
const everything = (token: string, patientId: string) =>
  api().get(`/api/v1/fhir/Patient/${patientId}/$everything`).set(bearer(token));
const register = (token: string, nationalId: string, dateOfBirth = '1990-01-01') =>
  api().post('/api/v1/patients').set(bearer(token)).send({
    nationalId,
    firstName: 'Arta',
    lastName: 'Krasniqi',
    dateOfBirth,
    sex: 'FEMALE',
  });
const primaryOf = async (patientId: string) =>
  (await db.select().from(patients).where(eq(patients.id, patientId)))[0]!.primaryFacilityId;
const auditsFor = (patientId: string, action: string) =>
  db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, action)));

/** Makes the database refuse audit rows of one action: the change must be rolled back with it. */
async function withAuditRefused<T>(action: string, fn: () => Promise<T>) {
  await db.execute(
    sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_audit_takeover() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = '${action}' THEN RAISE EXCEPTION 'audit refused (test)'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`),
  );
  await db.execute(
    sql.raw(`CREATE TRIGGER test_refuse_audit_takeover BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION test_refuse_audit_takeover()`),
  );
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw('DROP TRIGGER IF EXISTS test_refuse_audit_takeover ON audit_logs'));
    await db.execute(sql.raw('DROP FUNCTION IF EXISTS test_refuse_audit_takeover()'));
  }
}

beforeAll(async () => {
  admin = await account('ADMIN', null);
  ministry = await account('MINISTRY', null);
});

describe('a patient of a facility that left the service', () => {
  it('is found by exact national ID, taken over with the date of birth, and cared for as usual', async () => {
    // Facility A with patient P, in the care of A's doctor only.
    const aFacility = await createFacility();
    const aDirector = await account('DIRECTOR', aFacility.id);
    const aDoctor = await account('DOCTOR', aFacility.id);
    const portal = await account('PATIENT', null);
    const p = await createPatient(aFacility.id, { userId: portal.id, doctorId: aDoctor.id });
    const b = await facilityWithStaff();

    // While A is active, B sees nothing of P and cannot take P over.
    const before = await search(b.reception.token, p.nationalId);
    expect(before.body.items).toHaveLength(0);
    expect(before.body.closedFacilityPatients).toEqual([]);
    expect((await takeOver(b.reception.token, p.id, p.dateOfBirth)).status).toBe(403);

    await closeThroughOffboarding(aDirector.token);

    // B's reception finds P by the exact national ID: name and date of birth only, marked.
    const found = await search(b.reception.token, p.nationalId);
    expect(found.status).toBe(200);
    expect(found.body.items).toHaveLength(0);
    expect(found.body.closedFacilityPatients).toEqual([
      { id: p.id, firstName: p.firstName, lastName: p.lastName, dateOfBirth: p.dateOfBirth },
    ]);
    // The disclosure is in P's access log.
    const [searched] = await auditsFor(p.id, AuditAction.PATIENT_SEARCHED);
    expect(searched).toMatchObject({ actorUserId: b.reception.id, outcome: 'SUCCESS' });
    // A doctor's default list ("in my care") gets the same answer; nurses and directors too.
    expect(
      (await search(b.doctor.token, p.nationalId, 'mine')).body.closedFacilityPatients,
    ).toHaveLength(1);
    expect((await search(b.nurse.token, p.nationalId)).body.closedFacilityPatients).toHaveLength(1);
    expect((await search(b.director.token, p.nationalId)).body.closedFacilityPatients).toHaveLength(
      1,
    );
    // Partial or name searches never reveal another facility's patients.
    for (const term of [p.nationalId.slice(0, 6), p.lastName, `${p.firstName} ${p.lastName}`]) {
      const partial = await search(b.reception.token, term);
      expect(partial.body.items).toHaveLength(0);
      expect(partial.body.closedFacilityPatients).toEqual([]);
    }

    // Registering P again at B offers the take-over instead of a dead end.
    const conflict = await register(b.reception.token, p.nationalId);
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('PRIMARY_FACILITY_CLOSED');
    expect(conflict.body.error.details).toMatchObject({ patientId: p.id });

    // Break-glass works before the take-over, by the same rules as for own patients.
    expect((await everything(b.doctor.token, p.id)).status).toBe(403);
    const glass = await api()
      .post(`/api/v1/patients/${p.id}/emergency-access`)
      .set(bearer(b.doctor.token))
      .send({ reason: 'Unconscious patient brought in, history needed urgently' });
    expect(glass.status).toBe(201);
    expect((await everything(b.doctor.token, p.id)).status).toBe(200);
    expect((await api().get(`/api/v1/patients/${p.id}`).set(bearer(b.doctor.token))).status).toBe(
      200,
    );

    // A wrong date of birth is refused, counted and audited; the right one takes P over.
    const wrong = await takeOver(b.reception.token, p.id, '1991-01-01');
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('DATE_OF_BIRTH_MISMATCH');
    expect(await primaryOf(p.id)).toBe(aFacility.id);
    const [refused] = await auditsFor(p.id, AuditAction.PATIENT_TAKE_OVER_REFUSED);
    expect(refused).toMatchObject({ actorUserId: b.reception.id, outcome: 'DENIED' });
    // A code only – never the date that was given.
    expect(refused!.metadata).toEqual({ refused: 'DATE_OF_BIRTH_MISMATCH' });

    const ok = await takeOver(b.reception.token, p.id, p.dateOfBirth);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: p.id, primaryFacilityId: b.facility.id });
    expect(await primaryOf(p.id)).toBe(b.facility.id);
    const [taken] = await auditsFor(p.id, AuditAction.PATIENT_TAKEN_OVER);
    expect(taken).toMatchObject({
      actorUserId: b.reception.id,
      actorFacilityId: b.facility.id,
      resourceType: 'patient',
      resourceId: p.id,
    });
    expect(taken!.metadata).toEqual({
      fromFacilityId: aFacility.id,
      toFacilityId: b.facility.id,
    });
    // P is told in the portal and by e-mail – generic, no clinical details.
    const told = await db.select().from(notifications).where(eq(notifications.userId, portal.id));
    const notice = told.find((n) => n.title.includes(b.facility.name));
    expect(notice).toMatchObject({ type: 'registration', link: '/portal/access-log' });
    // In the patient's language too.
    expect(tr('sq', TOLD, { facility: 'X' })).not.toBe(tr('en', TOLD, { facility: 'X' }));
    expect(tr('sr', TOLD, { facility: 'X' })).not.toBe(tr('en', TOLD, { facility: 'X' }));
    const mails = await db.select().from(emailOutbox).where(eq(emailOutbox.userId, portal.id));
    expect(mails.length).toBeGreaterThan(0);
    // And P sees it in the access log.
    const log = await api().get('/api/v1/portal/access-log').set(bearer(portal.token));
    expect(log.body.items.map((e: { action: string }) => e.action)).toContain(
      AuditAction.PATIENT_TAKEN_OVER,
    );
    // Taken over once: a second time is refused.
    expect((await takeOver(b.reception.token, p.id, p.dateOfBirth)).status).toBe(409);

    // Now as any patient of B: the search lists P, B's doctor joins the care team and reads it all.
    const own = await search(b.reception.token, p.nationalId);
    expect(own.body.items.map((x: { id: string }) => x.id)).toEqual([p.id]);
    expect(own.body.closedFacilityPatients).toEqual([]);
    const joined = await api()
      .post(`/api/v1/patients/${p.id}/care-team`)
      .set(bearer(b.doctor.token))
      .send({});
    expect(joined.status).toBe(201);
    expect((await everything(b.doctor.token, p.id)).status).toBe(200);

    // P books B's doctor online.
    const day = addDays(localDate(new Date()), 7);
    const hours = await api()
      .put(`/api/v1/scheduling/doctors/${b.doctor.id}/availability`)
      .set(bearer(b.doctor.token))
      .send({
        blocks: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          weekday,
          startTime: '08:00',
          endTime: '10:00',
          slotMinutes: 20,
          portalBookable: true,
        })),
      });
    expect(hours.status).toBe(200);
    const doctors = await api().get('/api/v1/scheduling/doctors').set(bearer(portal.token));
    expect(doctors.body.items.map((d: { id: string }) => d.id)).toContain(b.doctor.id);
    const booked = await api()
      .post('/api/v1/scheduling/book')
      .set(bearer(portal.token))
      .send({
        doctorId: b.doctor.id,
        start: zonedToUtc(day, '08:20')!.toISOString(),
        reason: 'Kontroll i tensionit',
      });
    expect(booked.status).toBe(201);
  });

  it('limits repeated wrong dates of birth', async () => {
    const { patient } = await patientOfClosedFacility('1985-06-15');
    const b = await facilityWithStaff();
    for (const dob of ['1985-06-16', '1985-07-15', '1986-06-15']) {
      expect((await takeOver(b.nurse.token, patient.id, dob)).status).toBe(403);
    }
    // Further attempts by the same person are refused for a while – even with the right date.
    const blocked = await takeOver(b.nurse.token, patient.id, patient.dateOfBirth);
    expect(blocked.status).toBe(429);
    expect(await primaryOf(patient.id)).not.toBe(b.facility.id);
    expect(await auditsFor(patient.id, AuditAction.PATIENT_TAKE_OVER_REFUSED)).toHaveLength(3);
    // Concurrent wrong guesses are counted one after the other, never all let through.
    const c = await facilityWithStaff();
    const guesses = await Promise.all(
      ['1980-01-01', '1980-01-02', '1980-01-03', '1980-01-04', '1980-01-05'].map((dob) =>
        takeOver(c.reception.token, patient.id, dob),
      ),
    );
    expect(guesses.filter((r) => r.status === 403)).toHaveLength(3);
    expect(guesses.filter((r) => r.status === 429)).toHaveLength(2);
    // Others at B still can.
    expect((await takeOver(b.director.token, patient.id, patient.dateOfBirth)).status).toBe(200);
    expect(await primaryOf(patient.id)).toBe(b.facility.id);
  });

  it('never takes over a patient of an active facility, and only staff of an active facility take over', async () => {
    const active = await createFacility();
    const patient = await createPatient(active.id);
    const b = await facilityWithStaff();
    const refused = await takeOver(b.reception.token, patient.id, patient.dateOfBirth);
    expect(refused.status).toBe(403);
    expect(await primaryOf(patient.id)).toBe(active.id);
    // The active facility's patients are not offered either, and their registration conflict stays.
    expect(
      (await search(b.reception.token, patient.nationalId)).body.closedFacilityPatients,
    ).toEqual([]);
    const again = await register(b.reception.token, patient.nationalId);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('CONFLICT');
    expect(again.body.error.details).toBeUndefined();
    // Own patients are not "taken over".
    const own = await createPatient(b.facility.id);
    expect((await takeOver(b.reception.token, own.id, own.dateOfBirth)).status).toBe(409);

    // ADMIN, MINISTRY and patients are refused.
    const closed = await patientOfClosedFacility();
    const patientAccount = await account('PATIENT', null);
    for (const token of [admin.token, ministry.token, patientAccount.token, closed.portal.token]) {
      expect((await takeOver(token, closed.patient.id, closed.patient.dateOfBirth)).status).toBe(
        403,
      );
    }
    // Neither does the ADMIN or the Ministry find the patient.
    expect((await search(admin.token, closed.patient.nationalId)).status).toBe(403);
    expect((await search(ministry.token, closed.patient.nationalId)).status).toBe(403);
    // Staff of a facility that is itself inactive cannot take over.
    const inactive = await facilityWithStaff();
    await db
      .update(facilities)
      .set({ isActive: false })
      .where(eq(facilities.id, inactive.facility.id));
    expect(
      (await takeOver(inactive.reception.token, closed.patient.id, closed.patient.dateOfBirth))
        .status,
    ).toBe(403);
    expect(
      (await search(inactive.reception.token, closed.patient.nationalId)).body
        .closedFacilityPatients,
    ).toEqual([]);
    expect(await primaryOf(closed.patient.id)).toBe(closed.facility.id);
  });

  it('refuses a merged record', async () => {
    const { facility, patient } = await patientOfClosedFacility();
    const survivor = await createPatient(facility.id);
    await db.update(patients).set({ mergedIntoId: survivor.id }).where(eq(patients.id, patient.id));
    const b = await facilityWithStaff();
    const res = await takeOver(b.reception.token, patient.id, patient.dateOfBirth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PATIENT_MERGED');
    expect(await primaryOf(patient.id)).toBe(facility.id);
    // A merged record is not offered in the search either.
    expect(
      (await search(b.reception.token, patient.nationalId)).body.closedFacilityPatients,
    ).toEqual([]);
  });

  it('writes the audit entry in the same transaction: no audit, no take-over', async () => {
    const { facility, portal, patient } = await patientOfClosedFacility();
    const b = await facilityWithStaff();
    const res = await withAuditRefused(AuditAction.PATIENT_TAKEN_OVER, () =>
      takeOver(b.doctor.token, patient.id, patient.dateOfBirth),
    );
    expect(res.status).toBe(500);
    expect(await primaryOf(patient.id)).toBe(facility.id);
    const told = await db.select().from(notifications).where(eq(notifications.userId, portal.id));
    expect(told).toHaveLength(0);
    // Without the refusal it goes through, and the entry is the one in the access log.
    expect((await takeOver(b.doctor.token, patient.id, patient.dateOfBirth)).status).toBe(200);
    expect(await auditsFor(patient.id, AuditAction.PATIENT_TAKEN_OVER)).toHaveLength(1);
  });

  it('lets only one of two facilities taking over at the same moment win', async () => {
    const { patient } = await patientOfClosedFacility();
    const b = await facilityWithStaff();
    const c = await facilityWithStaff();
    const [rb, rc] = await Promise.all([
      takeOver(b.reception.token, patient.id, patient.dateOfBirth),
      takeOver(c.reception.token, patient.id, patient.dateOfBirth),
    ]);
    expect([rb.status, rc.status].sort()).toEqual([200, 403]);
    const winner = rb.status === 200 ? b : c;
    expect(await primaryOf(patient.id)).toBe(winner.facility.id);
    expect(await auditsFor(patient.id, AuditAction.PATIENT_TAKEN_OVER)).toHaveLength(1);
  });

  it('keeps break-glass within the facility for patients of active facilities', async () => {
    const active = await createFacility();
    const patient = await createPatient(active.id);
    const b = await facilityWithStaff();
    const res = await api()
      .post(`/api/v1/patients/${patient.id}/emergency-access`)
      .set(bearer(b.doctor.token))
      .send({ reason: 'Unconscious patient brought in, history needed urgently' });
    expect(res.status).toBe(403);
  });
});
