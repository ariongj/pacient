import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Decrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { db, pool } from '../src/db/client.js';
import {
  auditLogs,
  facilities,
  facilityOffboardingExportPatients,
  facilityOffboardings,
  integrationClients,
  notifications,
  patientDocuments,
  patients,
  refreshTokens,
  subscriptionEvents,
  subscriptionPlans,
  subscriptions,
  users,
  workerRuns,
} from '../src/db/schema.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import {
  endPlan,
  runOffboardingWorker,
  runPendingExports,
  serviceEndOf,
  sweepFiles,
  todayInKosovo,
  validateRecipient,
} from '../src/modules/offboarding/offboarding.service.js';
import { withoutLinkToken } from '../src/modules/offboarding/offboarding.routes.js';
import { addDays } from '../src/modules/scheduling/time.js';
import type { Subscription } from '../src/modules/subscriptions/subscriptions.service.js';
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
 * Ending a customer: a director asks, the administrator schedules it with the agreed date (which
 * cancels the subscription through its own logic), the facility exports its patients' records
 * encrypted to its own age key and downloads them once per link, a director confirms, and the
 * administrator closes it – disabling staff accounts only. Patient records stay in the national
 * record. Every step is audited in its transaction; the administrator sees the export's status,
 * size and hash, never the file. Each scenario has facilities of its own.
 */

const DAY = 86_400_000;
const today = () => todayInKosovo();

type Account = { id: string; email: string; token: string };
let admin: Account;
let ministry: Account;
let identity: string;
let recipient: string;

async function account(
  role: 'ADMIN' | 'MINISTRY' | 'DIRECTOR' | 'DOCTOR',
  facilityId: string | null,
) {
  const u = await createUser(role, facilityId);
  return { id: u.id, email: u.email, token: await login(u.email) };
}

/**
 * A facility with a director, a doctor and (unless told otherwise) a running subscription. Its
 * period ends in 35 days: after the agreed dates the tests use, and outside the 30 days of the
 * platform overview's renewals, which other test files count on while these run.
 */
async function customer(
  opts: { subscription?: Partial<typeof subscriptions.$inferInsert> | null } = {},
) {
  const facility = await createFacility();
  const director = await account('DIRECTOR', facility.id);
  const doctor = await account('DOCTOR', facility.id);
  let subscriptionId: string | null = null;
  if (opts.subscription !== null) {
    const [plan] = await db
      .insert(subscriptionPlans)
      .values({
        code: `OB-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Offboarding test plan',
        monthlyPriceCents: 10_000,
        yearlyPriceCents: 100_000,
      })
      .returning();
    const [s] = await db
      .insert(subscriptions)
      .values({
        facilityId: facility.id,
        planId: plan!.id,
        status: 'ACTIVE',
        priceCents: 10_000,
        currentPeriodStart: new Date(Date.now() - 10 * DAY),
        currentPeriodEnd: new Date(Date.now() + 35 * DAY),
        ...opts.subscription,
      })
      .returning();
    subscriptionId = s!.id;
  }
  return { facility, director, doctor, subscriptionId };
}

type Customer = Awaited<ReturnType<typeof customer>>;

const ask = (
  token: string,
  body: Record<string, unknown> = { reason: 'We merge with the regional hospital.' },
) => api().post('/api/v1/offboarding').set(bearer(token)).send(body);
const mine = (token: string) => api().get('/api/v1/offboarding').set(bearer(token));
const schedule = (id: string, agreedEndAt: string, note = 'Agreed in the contract, clause 12.') =>
  api()
    .post(`/api/v1/admin/offboardings/${id}/schedule`)
    .set(bearer(admin.token))
    .send({ agreedEndAt, note });
const startExport = (token: string, id: string, key = recipient) =>
  api()
    .post(`/api/v1/offboarding/${id}/export`)
    .set(bearer(token))
    .set('X-Reauth-Password', reauthHeader())
    .send({ recipient: key });
const makeLink = (token: string, id: string) =>
  api()
    .post(`/api/v1/offboarding/${id}/download-link`)
    .set(bearer(token))
    .set('X-Reauth-Password', reauthHeader());
const confirm = (token: string, id: string) =>
  api()
    .post(`/api/v1/offboarding/${id}/confirm`)
    .set(bearer(token))
    .set('X-Reauth-Password', reauthHeader());
const withdrawByOperator = (id: string, note = 'The facility renewed its contract.') =>
  api().post(`/api/v1/admin/offboardings/${id}/withdraw`).set(bearer(admin.token)).send({ note });
const close = (id: string) =>
  api()
    .post(`/api/v1/admin/offboardings/${id}/close`)
    .set(bearer(admin.token))
    .set('X-Reauth-Password', reauthHeader());
/**
 * The export by its link, its body kept as bytes: the button of the link's page sends the form
 * (POST, urlencoded, as a browser does).
 */
const download = (linkPath: string) =>
  api()
    .post(`/api/v1${linkPath}`)
    .type('form')
    .send('')
    .buffer(true)
    .parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    });

/** The patients listed for an offboarding's export. */
const listedPatients = async (id: string) =>
  (
    await db
      .select({ patientId: facilityOffboardingExportPatients.patientId })
      .from(facilityOffboardingExportPatients)
      .where(eq(facilityOffboardingExportPatients.offboardingId, id))
  )
    .map((r) => r.patientId)
    .sort();
const exportDir = () => path.resolve(env.OFFBOARDING_EXPORT_DIR);
/** The files of one offboarding in the export directory. */
const filesOf = async (id: string) =>
  (await readdir(exportDir())).filter((f) => f.startsWith(`${id}-`)).sort();

const rowOf = async (id: string) =>
  (await db.select().from(facilityOffboardings).where(eq(facilityOffboardings.id, id)))[0]!;
const subscriptionOf = async (id: string) =>
  (await db.select().from(subscriptions).where(eq(subscriptions.id, id)))[0]!;
const auditsOf = (facilityId: string, action?: string) =>
  db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.resourceType, 'facility'),
        eq(auditLogs.resourceId, facilityId),
        action ? eq(auditLogs.action, action) : undefined,
      ),
    );
/** The subscription's audit entries written by the system (the offboarding job). */
const systemSteps = (subscriptionId: string) =>
  db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, AuditAction.SUBSCRIPTION_CHANGED),
        eq(auditLogs.resourceId, subscriptionId),
        sql`${auditLogs.actorUserId} IS NULL`,
      ),
    );
const notificationsOf = (userId: string) =>
  db.select().from(notifications).where(eq(notifications.userId, userId));

/** Makes the database refuse audit rows of one action: the change must be rolled back with it. */
async function withAuditRefused<T>(action: string, fn: () => Promise<T>) {
  await db.execute(
    sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_audit_offboarding() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = '${action}' THEN RAISE EXCEPTION 'audit refused (test)'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`),
  );
  await db.execute(
    sql.raw(`CREATE TRIGGER test_refuse_audit_offboarding BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION test_refuse_audit_offboarding()`),
  );
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw('DROP TRIGGER IF EXISTS test_refuse_audit_offboarding ON audit_logs'));
    await db.execute(sql.raw('DROP FUNCTION IF EXISTS test_refuse_audit_offboarding()'));
  }
}

/** Requests and schedules the end of `c` for `agreedEndAt`; returns the offboarding id. */
async function scheduled(c: Customer, agreedEndAt = addDays(today(), 10)) {
  const res = await ask(c.director.token);
  expect(res.status).toBe(201);
  expect((await schedule(res.body.id, agreedEndAt)).status).toBe(200);
  return res.body.id as string;
}

/** Decrypts an export with the facility's identity and returns its lines. */
async function decrypt(file: Buffer) {
  const d = new Decrypter();
  d.addIdentity(identity);
  const text = await d.decrypt(new Uint8Array(file), 'text');
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

beforeAll(async () => {
  admin = await account('ADMIN', null);
  ministry = await account('MINISTRY', null);
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
});

describe('access', () => {
  it('lets only a facility’s directors ask, and only administrators schedule and close', async () => {
    const c = await customer();
    const patientUser = await createUser('PATIENT');
    const patientToken = await login(patientUser.email);
    expect((await api().get('/api/v1/offboarding')).status).toBe(401);
    for (const token of [c.doctor.token, ministry.token, admin.token, patientToken]) {
      expect((await mine(token)).status).toBe(403);
      expect((await ask(token)).status).toBe(403);
    }
    for (const token of [c.director.token, c.doctor.token, ministry.token]) {
      expect((await api().get('/api/v1/admin/offboardings').set(bearer(token))).status).toBe(403);
    }
  });

  it('keeps one facility’s request from another facility’s director', async () => {
    const c = await customer();
    const other = await customer();
    const res = await ask(c.director.token);
    const id = res.body.id as string;
    expect((await mine(other.director.token)).body.current).toBeNull();
    for (const call of [
      api().post(`/api/v1/offboarding/${id}/withdraw`).set(bearer(other.director.token)).send({}),
      startExport(other.director.token, id),
      confirm(other.director.token, id),
      makeLink(other.director.token, id),
    ]) {
      expect((await call).status).toBe(404);
    }
    expect((await rowOf(id)).status).toBe('REQUESTED');
  });
});

describe('asking to end the service', () => {
  it('records the request, tells the operator and refuses a second one', async () => {
    const c = await customer();
    const wished = addDays(today(), 60);
    const res = await ask(c.director.token, {
      reason: 'The clinic merges with the regional hospital.',
      wishedEndAt: wished,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'REQUESTED',
      reason: 'The clinic merges with the regional hospital.',
      wishedEndAt: wished,
      agreedEndAt: null,
      export: { status: 'NONE', onServer: false },
      closeBlockers: ['NOT_SCHEDULED'],
    });
    const audits = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_REQUESTED);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorUserId: c.director.id, actorRole: 'DIRECTOR' });
    const told = await notificationsOf(admin.id);
    expect(
      told.some((n) => n.title.includes(c.facility.name) && n.link?.endsWith(c.facility.id)),
    ).toBe(true);
    const again = await ask(c.director.token);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('Your facility has already asked to end the service.');
    const view = await mine(c.director.token);
    expect(view.body.current.id).toBe(res.body.id);
    expect(view.body.openWork).toMatchObject({ admitted: 0, upcomingAppointments: 0 });
  });

  it('refuses a reason with a personal number and a wished date in the past', async () => {
    const c = await customer();
    expect((await ask(c.director.token, { reason: 'x' })).status).toBe(400);
    const personal = await ask(c.director.token, { reason: 'Patient 1234567890 moves with us.' });
    expect(personal.status).toBe(400);
    expect(personal.body.error.message).toContain('Do not include patient information');
    const past = await ask(c.director.token, {
      reason: 'We close the clinic.',
      wishedEndAt: addDays(today(), -1),
    });
    expect(past.status).toBe(400);
    expect(past.body.error.details).toEqual([expect.objectContaining({ path: 'wishedEndAt' })]);
    expect(
      await db
        .select()
        .from(facilityOffboardings)
        .where(eq(facilityOffboardings.facilityId, c.facility.id)),
    ).toHaveLength(0);
  });

  it('is rolled back when its audit entry cannot be written', async () => {
    const c = await customer();
    const res = await withAuditRefused(AuditAction.FACILITY_OFFBOARDING_REQUESTED, () =>
      ask(c.director.token),
    );
    expect(res.status).toBe(500);
    expect(
      await db
        .select()
        .from(facilityOffboardings)
        .where(eq(facilityOffboardings.facilityId, c.facility.id)),
    ).toHaveLength(0);
  });

  it('restricts nothing: sign-in and clinical work go on (H74)', async () => {
    const c = await customer();
    const patient = await createPatient(c.facility.id, { doctorId: c.doctor.id });
    const id = await scheduled(c);
    await confirm(c.director.token, id);
    expect(await login(c.doctor.email)).toBeTruthy();
    const chart = await api().get(`/api/v1/patients/${patient.id}`).set(bearer(c.doctor.token));
    expect(chart.status).toBe(200);
  });

  it('can be withdrawn by a director, and asked again afterwards', async () => {
    const c = await customer();
    const res = await ask(c.director.token);
    const withdrawn = await api()
      .post(`/api/v1/offboarding/${res.body.id}/withdraw`)
      .set(bearer(c.director.token))
      .send({ reason: 'The merger was called off.' });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.status).toBe('WITHDRAWN');
    expect(await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_WITHDRAWN)).toHaveLength(
      1,
    );
    const twice = await api()
      .post(`/api/v1/offboarding/${res.body.id}/withdraw`)
      .set(bearer(c.director.token))
      .send({});
    expect(twice.status).toBe(409);
    expect((await ask(c.director.token)).status).toBe(201);
    const view = await mine(c.director.token);
    expect(view.body.past.map((o: { status: string }) => o.status)).toEqual(['WITHDRAWN']);
  });

  it('is withdrawn by the operator once scheduled, when the facility stays', async () => {
    const c = await customer();
    const id = await scheduled(c, addDays(today(), 10));
    // Agreed in the contract: the director asks the operator.
    const byDirector = await api()
      .post(`/api/v1/offboarding/${id}/withdraw`)
      .set(bearer(c.director.token))
      .send({});
    expect(byDirector.status).toBe(409);
    expect(byDirector.body.error.message).toContain('contact the operator');
    expect((await rowOf(id)).status).toBe('SCHEDULED');
    for (const token of [c.director.token, c.doctor.token, ministry.token]) {
      const refused = await api()
        .post(`/api/v1/admin/offboardings/${id}/withdraw`)
        .set(bearer(token))
        .send({ note: 'The facility stays.' });
      expect(refused.status).toBe(403);
    }
    expect((await withdrawByOperator(id, 'x')).status).toBe(400);
    expect((await withdrawByOperator(id, 'Patient 1234567890 stays.')).status).toBe(400);
    const refused = await withAuditRefused(AuditAction.FACILITY_OFFBOARDING_WITHDRAWN, () =>
      withdrawByOperator(id),
    );
    expect(refused.status).toBe(500);
    expect((await rowOf(id)).status).toBe('SCHEDULED');

    const withdrawn = await withdrawByOperator(id);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body).toMatchObject({ status: 'WITHDRAWN', facilityActive: true });
    const [entry] = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_WITHDRAWN);
    expect(entry).toMatchObject({ actorUserId: admin.id, actorRole: 'ADMIN' });
    expect(entry!.metadata).toMatchObject({
      offboardingId: id,
      from: 'SCHEDULED',
      by: 'operator',
      note: 'The facility renewed its contract.',
    });
    expect(
      (await notificationsOf(c.director.id)).some((n) => n.title.includes('your facility stays')),
    ).toBe(true);
    expect((await withdrawByOperator(id)).status).toBe(409);
    // The job no longer ends the subscription for it once the date has passed.
    await runOffboardingWorker(new Date(Date.now() + 30 * DAY), { facilityIds: [c.facility.id] });
    expect((await subscriptionOf(c.subscriptionId!)).status).toBe('ACTIVE');
    // The facility may ask again later.
    expect((await ask(c.director.token)).status).toBe(201);
  });
});

describe('the subscription and the agreed end date', () => {
  const sub = (over: Partial<Subscription>): Subscription =>
    ({
      status: 'ACTIVE',
      cancelAtPeriodEnd: false,
      trialEndsAt: null,
      currentPeriodEnd: serviceEndOf('2027-03-31'),
      ...over,
    }) as Subscription;
  const now = new Date('2027-01-15T10:00:00Z');

  it('plans the end through the subscription’s own logic', () => {
    expect(endPlan(null, '2027-03-31', now)).toBe('NONE');
    expect(endPlan(sub({ status: 'CANCELLED' }), '2027-03-31', now)).toBe('ENDED');
    expect(endPlan(sub({}), '2027-01-10', now)).toBe('END_NOW');
    // The running period's last day is the agreed date: cancel at the end of the period.
    expect(endPlan(sub({}), '2027-03-31', now)).toBe('AT_PERIOD_END');
    // The date falls inside the running period: the job ends it on that date.
    expect(endPlan(sub({}), '2027-02-15', now)).toBe('ON_AGREED_DATE');
    // More periods to run: it renews, and the job looks again after each renewal.
    expect(endPlan(sub({}), '2027-06-30', now)).toBe('LATER');
    expect(endPlan(sub({ cancelAtPeriodEnd: true }), '2027-06-30', now)).toBe('CANCELLED');
    expect(endPlan(sub({ cancelAtPeriodEnd: true }), '2027-02-15', now)).toBe('ON_AGREED_DATE');
    expect(endPlan(sub({ status: 'SUSPENDED' }), '2027-03-31', now)).toBe('ON_AGREED_DATE');
    expect(
      endPlan(sub({ status: 'TRIAL', trialEndsAt: serviceEndOf('2027-02-28') }), '2027-02-28', now),
    ).toBe('AT_PERIOD_END');
  });

  it('leaves a subscription that runs past the date to the job, and tells the directors', async () => {
    const c = await customer();
    const agreed = addDays(today(), 5);
    const res = await ask(c.director.token);
    const done = await schedule(res.body.id, agreed);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'SCHEDULED', agreedEndAt: agreed });
    const s = await subscriptionOf(c.subscriptionId!);
    expect(s).toMatchObject({ status: 'ACTIVE', cancelAtPeriodEnd: false });
    const [entry] = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_SCHEDULED);
    expect(entry).toMatchObject({ actorUserId: admin.id, actorRole: 'ADMIN' });
    expect(entry!.metadata).toMatchObject({ agreedEndAt: agreed, subscription: 'ON_AGREED_DATE' });
    expect(
      (await notificationsOf(c.director.id)).some((n) => n.link === '/director/end-service'),
    ).toBe(true);
    // Nothing happens before the date…
    await runOffboardingWorker(new Date(), { facilityIds: [c.facility.id] });
    expect((await subscriptionOf(c.subscriptionId!)).status).toBe('ACTIVE');
    // …and on the day after it the subscription ends on the agreed date, by the system.
    const after = new Date(serviceEndOf(agreed).getTime() + 60_000);
    const run = await runOffboardingWorker(after, { facilityIds: [c.facility.id] });
    expect(run.subscriptionsEnded).toBe(1);
    const ended = await subscriptionOf(c.subscriptionId!);
    expect(ended.status).toBe('CANCELLED');
    expect(ended.cancelledAt?.getTime()).toBe(serviceEndOf(agreed).getTime());
    const [event] = await db
      .select()
      .from(subscriptionEvents)
      .where(
        and(
          eq(subscriptionEvents.subscriptionId, c.subscriptionId!),
          eq(subscriptionEvents.type, 'CANCELLED'),
        ),
      );
    expect(event).toMatchObject({ actorId: null, note: 'Agreed in the contract, clause 12.' });
    // Audited as the system's step, in the same transaction, without the note.
    const [ended1] = await systemSteps(c.subscriptionId!);
    expect(ended1).toMatchObject({ actorUserId: null, actorRole: null });
    expect(ended1!.metadata).toEqual({
      event: 'CANCELLED',
      facilityId: c.facility.id,
      offboardingId: res.body.id,
      agreedEndAt: agreed,
    });
    // Listed with the administrative actions (Customers and billing).
    const listed = await api()
      .get('/api/v1/admin/audit?category=billing&pageSize=100')
      .set(bearer(admin.token));
    expect((listed.body.items as { id: string }[]).some((a) => a.id === ended1!.id)).toBe(true);
    // Idempotent.
    expect(
      (await runOffboardingWorker(after, { facilityIds: [c.facility.id] })).subscriptionsEnded,
    ).toBe(0);
    expect(await systemSteps(c.subscriptionId!)).toHaveLength(1);
  });

  it('cancels at the end of the period when its last day is the agreed date', async () => {
    const agreed = addDays(today(), 32);
    const c = await customer({ subscription: { currentPeriodEnd: serviceEndOf(agreed) } });
    await scheduled(c, agreed);
    const s = await subscriptionOf(c.subscriptionId!);
    expect(s).toMatchObject({ status: 'ACTIVE', cancelAtPeriodEnd: true });
    const changed = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.SUBSCRIPTION_CHANGED),
          eq(auditLogs.resourceId, c.subscriptionId!),
        ),
      );
    expect(changed.map((a) => (a.metadata as { event: string }).event)).toEqual([
      'CANCELLATION_SCHEDULED',
    ]);
  });

  it('ends it on the agreed date when that date has passed, and leaves an ended one alone', async () => {
    const c = await customer();
    const agreed = addDays(today(), -20);
    await scheduled(c, agreed);
    const s = await subscriptionOf(c.subscriptionId!);
    expect(s.status).toBe('CANCELLED');
    // As the job and closing do: the end of the agreed day, not the moment of scheduling.
    expect(s.cancelledAt?.getTime()).toBe(serviceEndOf(agreed).getTime());
    const [changed] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.SUBSCRIPTION_CHANGED),
          eq(auditLogs.resourceId, c.subscriptionId!),
        ),
      );
    expect(changed).toMatchObject({ actorUserId: admin.id });

    const ended = await customer({
      subscription: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    const id = await scheduled(ended, addDays(today(), -3));
    const [entry] = await auditsOf(ended.facility.id, AuditAction.FACILITY_OFFBOARDING_SCHEDULED);
    expect(entry!.metadata).toMatchObject({ subscription: 'ENDED', offboardingId: id });
    expect(
      await db
        .select()
        .from(subscriptionEvents)
        .where(eq(subscriptionEvents.subscriptionId, ended.subscriptionId!)),
    ).toHaveLength(0);

    const none = await customer({ subscription: null });
    await scheduled(none, addDays(today(), 3));
  });

  it('schedules a cancellation itself when a renewal makes the period end on the date', async () => {
    const agreed = addDays(today(), 40);
    const c = await customer();
    await scheduled(c, agreed);
    expect((await subscriptionOf(c.subscriptionId!)).cancelAtPeriodEnd).toBe(false);
    // The subscription worker renewed it: its new period ends with the agreed date.
    await db
      .update(subscriptions)
      .set({ currentPeriodStart: new Date(), currentPeriodEnd: serviceEndOf(agreed) })
      .where(eq(subscriptions.id, c.subscriptionId!));
    const run = await runOffboardingWorker(new Date(), { facilityIds: [c.facility.id] });
    expect(run.cancellationsScheduled).toBe(1);
    expect((await subscriptionOf(c.subscriptionId!)).cancelAtPeriodEnd).toBe(true);
    const [event] = await db
      .select()
      .from(subscriptionEvents)
      .where(
        and(
          eq(subscriptionEvents.subscriptionId, c.subscriptionId!),
          eq(subscriptionEvents.type, 'CANCELLATION_SCHEDULED'),
        ),
      );
    expect(event).toMatchObject({ actorId: null });
    const [step] = await systemSteps(c.subscriptionId!);
    expect(step).toMatchObject({ actorUserId: null });
    expect(step!.metadata).toMatchObject({
      event: 'CANCELLATION_SCHEDULED',
      offboardingId: expect.any(String),
      agreedEndAt: agreed,
    });
  });

  it('is rolled back with the subscription’s cancellation when its audit entry fails', async () => {
    const c = await customer();
    const res = await ask(c.director.token);
    const refused = await withAuditRefused(AuditAction.FACILITY_OFFBOARDING_SCHEDULED, () =>
      schedule(res.body.id, addDays(today(), -2)),
    );
    expect(refused.status).toBe(500);
    expect(await rowOf(res.body.id)).toMatchObject({ status: 'REQUESTED', agreedEndAt: null });
    expect((await subscriptionOf(c.subscriptionId!)).status).toBe('ACTIVE');
  });

  it('can be moved to another date while open', async () => {
    const c = await customer();
    const first = addDays(today(), 30);
    const id = await scheduled(c, first);
    const second = addDays(today(), 45);
    const moved = await schedule(id, second, 'The contract was extended by two weeks.');
    expect(moved.body).toMatchObject({ status: 'SCHEDULED', agreedEndAt: second });
    const entries = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_SCHEDULED);
    expect(entries.map((e) => (e.metadata as { previous: string | null }).previous).sort()).toEqual(
      [first, null].sort(),
    );
    const view = await mine(c.director.token);
    expect(view.body.current).toMatchObject({
      agreedEndAt: second,
      notes: 'The contract was extended by two weeks.',
    });
  });

  it('withdraws its own cancellation when the date moves later, and plans again', async () => {
    const first = addDays(today(), 32);
    const c = await customer({ subscription: { currentPeriodEnd: serviceEndOf(first) } });
    const id = await scheduled(c, first);
    expect((await subscriptionOf(c.subscriptionId!)).cancelAtPeriodEnd).toBe(true);
    // The contract is extended: the subscription renews again until the new date.
    const later = addDays(today(), 92);
    const moved = await schedule(id, later, 'The contract was extended to the spring.');
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ status: 'SCHEDULED', agreedEndAt: later });
    expect(await subscriptionOf(c.subscriptionId!)).toMatchObject({
      status: 'ACTIVE',
      cancelAtPeriodEnd: false,
    });
    const history = await db
      .select()
      .from(subscriptionEvents)
      .where(eq(subscriptionEvents.subscriptionId, c.subscriptionId!))
      .orderBy(subscriptionEvents.createdAt);
    expect(history.map((e) => e.type)).toEqual([
      'CANCELLATION_SCHEDULED',
      'CANCELLATION_WITHDRAWN',
    ]);
    expect(history[1]).toMatchObject({
      actorId: admin.id,
      note: 'The contract was extended to the spring.',
    });
    const changed = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.SUBSCRIPTION_CHANGED),
          eq(auditLogs.resourceId, c.subscriptionId!),
        ),
      );
    expect(changed.map((a) => (a.metadata as { event: string }).event).sort()).toEqual([
      'CANCELLATION_SCHEDULED',
      'CANCELLATION_WITHDRAWN',
    ]);
    const withdrawal = changed.find(
      (a) => (a.metadata as { event: string }).event === 'CANCELLATION_WITHDRAWN',
    );
    expect(withdrawal).toMatchObject({ actorUserId: admin.id });
    expect(withdrawal!.metadata).toEqual({
      event: 'CANCELLATION_WITHDRAWN',
      facilityId: c.facility.id,
      offboardingId: id,
    });
    const entries = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_SCHEDULED);
    expect(entries.map((e) => e.metadata)).toContainEqual(
      expect.objectContaining({
        previous: first,
        agreedEndAt: later,
        subscription: 'LATER',
        cancellationWithdrawn: true,
      }),
    );
    // Moved back to the period's last day, it is cancelled for it again.
    expect((await schedule(id, first)).status).toBe(200);
    expect((await subscriptionOf(c.subscriptionId!)).cancelAtPeriodEnd).toBe(true);
    // Moved earlier, the cancellation stays and the job ends it on the earlier date.
    const earlier = addDays(today(), 20);
    expect((await schedule(id, earlier)).status).toBe(200);
    expect((await subscriptionOf(c.subscriptionId!)).cancelAtPeriodEnd).toBe(true);
    const [last] = (
      await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_SCHEDULED)
    ).filter((e) => (e.metadata as { agreedEndAt: string }).agreedEndAt === earlier);
    expect(last!.metadata).toMatchObject({ subscription: 'ON_AGREED_DATE' });
    expect(last!.metadata).not.toHaveProperty('cancellationWithdrawn');
  });

  it('leaves a cancellation that was there before the facility asked', async () => {
    const first = addDays(today(), 32);
    const c = await customer({
      subscription: { currentPeriodEnd: serviceEndOf(first), cancelAtPeriodEnd: true },
    });
    const id = await scheduled(c, first);
    expect((await schedule(id, addDays(today(), 92))).status).toBe(200);
    expect((await subscriptionOf(c.subscriptionId!)).cancelAtPeriodEnd).toBe(true);
    const entries = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_SCHEDULED);
    expect(entries.map((e) => (e.metadata as { subscription: string }).subscription)).toEqual([
      'CANCELLED',
      'CANCELLED',
    ]);
  });

  it('refuses a later date once it has ended the subscription, until a new one is started', async () => {
    const c = await customer();
    const passed = addDays(today(), -3);
    const id = await scheduled(c, passed);
    expect((await subscriptionOf(c.subscriptionId!)).status).toBe('CANCELLED');
    const refused = await schedule(id, addDays(today(), 30), 'The facility stays two more months.');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'The subscription has already ended. To agree a later end of the service, start a new subscription for the facility first.',
    );
    expect(await rowOf(id)).toMatchObject({
      agreedEndAt: passed,
      notes: 'Agreed in the contract, clause 12.',
    });
    // Another date that has passed as well corrects the date; a later one is still refused.
    expect((await schedule(id, addDays(today(), -2))).status).toBe(200);
    expect((await schedule(id, addDays(today(), 30))).status).toBe(409);
    // Once the operator has started a new subscription, the end can be agreed later.
    await db
      .update(subscriptions)
      .set({
        status: 'ACTIVE',
        cancelledAt: null,
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 35 * DAY),
      })
      .where(eq(subscriptions.id, c.subscriptionId!));
    const moved = await schedule(id, addDays(today(), 30));
    expect(moved.status).toBe(200);
    expect(await subscriptionOf(c.subscriptionId!)).toMatchObject({ status: 'ACTIVE' });
  });

  it('refuses scheduling a withdrawn request and a note with a personal number', async () => {
    const c = await customer();
    const res = await ask(c.director.token);
    expect((await schedule(res.body.id, addDays(today(), 5), 'ok')).status).toBe(400);
    expect(
      (await schedule(res.body.id, addDays(today(), 5), 'Patient 1234567890 stays with us.'))
        .status,
    ).toBe(400);
    await api()
      .post(`/api/v1/offboarding/${res.body.id}/withdraw`)
      .set(bearer(c.director.token))
      .send({});
    expect((await schedule(res.body.id, addDays(today(), 5))).status).toBe(409);
  });
});

describe('the export', () => {
  it('keeps a download link’s token out of the request log', () => {
    expect(withoutLinkToken(`/api/v1/offboarding/download/${randomUUID()}.${'A'.repeat(43)}`)).toBe(
      '/api/v1/offboarding/download/:token',
    );
    expect(withoutLinkToken('/api/v1/offboarding/abc/confirm')).toBe(
      '/api/v1/offboarding/abc/confirm',
    );
  });

  it('validates the facility’s public key, refusing a secret key', () => {
    expect(validateRecipient(` ${recipient} `)).toBe(recipient);
    expect(validateRecipient(recipient.toUpperCase())).toBe(recipient);
    expect(() => validateRecipient('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5')).toThrow(/not an age/);
    expect(() => validateRecipient(`${recipient.slice(0, -1)}q`)).toThrow(/not an age/);
    expect(() => validateRecipient(identity)).toThrow(/secret key/);
  });

  it('is possible once the end is scheduled, with the password again', async () => {
    const c = await customer();
    const res = await ask(c.director.token);
    const early = await startExport(c.director.token, res.body.id);
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('has not scheduled the end of the service yet');
    await schedule(res.body.id, addDays(today(), 10));
    const noPassword = await api()
      .post(`/api/v1/offboarding/${res.body.id}/export`)
      .set(bearer(c.director.token))
      .send({ recipient });
    expect(noPassword.status).toBe(401);
    expect(noPassword.body.error.code).toBe('REAUTH_REQUIRED');
    const secret = await startExport(c.director.token, res.body.id, identity);
    expect(secret.status).toBe(400);
    expect(JSON.stringify(secret.body)).not.toContain(identity.slice(16));
    expect((await rowOf(res.body.id)).exportRecipient).toBeNull();
  });

  it('writes one encrypted file of the facility’s patients, which the administrator never sees', async () => {
    const c = await customer();
    const p1 = await createPatient(c.facility.id, { doctorId: c.doctor.id });
    const p2 = await createPatient(c.facility.id);
    const elsewhere = await createPatient((await createFacility()).id);
    const [doc] = await db
      .insert(patientDocuments)
      .values({
        patientId: p1.id,
        category: 'DISCHARGE_SUMMARY',
        title: 'Discharge summary',
        fileName: 'discharge.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        sha256: 'c'.repeat(64),
        uploadedById: c.doctor.id,
      })
      .returning();
    const id = await scheduled(c);
    const started = await startExport(c.director.token, id);
    expect(started.status).toBe(202);
    expect(started.body.export).toMatchObject({ status: 'RUNNING' });
    expect(started.body.exportRecipient).toBe(recipient);
    expect(
      await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_EXPORT_STARTED),
    ).toHaveLength(1);
    expect((await startExport(c.director.token, id)).status).toBe(409);

    expect(await runPendingExports({ ids: [id] })).toBe(1);
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'EXPORT_READY', exportStatus: 'READY' });
    expect(row.exportSha256).toMatch(/^[0-9a-f]{64}$/);
    const dir = path.resolve(env.OFFBOARDING_EXPORT_DIR);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    const file = path.join(dir, row.exportPath!);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    // One file: the patients of the export are listed in the database, never in a file next to it.
    expect(await filesOf(id)).toEqual([row.exportPath]);
    expect(await listedPatients(id)).toEqual([p1.id, p2.id].sort());
    const bytes = await readFile(file);
    expect(bytes.length).toBe(row.exportSizeBytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(row.exportSha256);
    // Encrypted: no name or record id of a patient can be read on the server.
    expect(bytes.includes(Buffer.from(p1.lastName))).toBe(false);
    expect(bytes.includes(Buffer.from(p1.id))).toBe(false);

    const lines = await decrypt(bytes);
    expect(lines[0]).toMatchObject({
      kind: 'pacient.facility-export',
      facility: { id: c.facility.id, code: c.facility.code },
      patients: 2,
    });
    const bundles = lines.filter((l) => l.resourceType === 'Bundle');
    const patientIds = bundles.map(
      (b) => (b.entry as { resource: { resourceType: string; id: string } }[])[0]!.resource.id,
    );
    expect(patientIds.sort()).toEqual([p1.id, p2.id].sort());
    expect(patientIds).not.toContain(elsewhere.id);
    expect(lines).toContainEqual(
      expect.objectContaining({
        kind: 'pacient.document',
        patientId: p1.id,
        documentId: doc!.id,
        title: 'Discharge summary',
        sha256: 'c'.repeat(64),
        sizeBytes: 2048,
      }),
    );
    expect(lines.at(-1)).toMatchObject({ kind: 'pacient.export-end', patients: 2, documents: 1 });

    // The system's entry: size and hash only.
    const [ready] = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_EXPORT_READY);
    expect(ready).toMatchObject({ actorUserId: null });
    expect(ready!.metadata).toEqual({ sizeBytes: row.exportSizeBytes, sha256: row.exportSha256 });
    expect(
      (await notificationsOf(c.director.id)).some((n) => n.title.includes('ready to download')),
    ).toBe(true);
    const runs = await db.select().from(workerRuns).where(eq(workerRuns.worker, 'offboarding'));
    expect(runs.some((r) => r.ok && (r.summary as { patients?: number })?.patients === 2)).toBe(
      true,
    );

    // The administrator: status, size and hash – no key, no file, no link.
    const seen = await api()
      .get(`/api/v1/admin/organizations/${c.facility.id}/offboarding`)
      .set(bearer(admin.token));
    expect(seen.status).toBe(200);
    expect(seen.body.current.export).toMatchObject({
      status: 'READY',
      sizeBytes: row.exportSizeBytes,
      sha256: row.exportSha256,
      onServer: true,
    });
    const text = JSON.stringify(seen.body);
    expect(text).not.toContain(recipient);
    expect(text).not.toContain(row.exportPath!);
    expect(text).not.toContain('exportRecipient');
    expect(text).not.toContain('linkExpiresAt');
    const list = await api().get('/api/v1/admin/offboardings').set(bearer(admin.token));
    expect(JSON.stringify(list.body)).not.toContain(recipient);
    // An administrator cannot make a download link.
    expect((await makeLink(admin.token, id)).status).toBe(403);
  });

  it('is downloaded once per link by a director, audited for the facility and each patient', async () => {
    const c = await customer();
    const patientUser = await createUser('PATIENT');
    const patient = await createPatient(c.facility.id, { userId: patientUser.id });
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    const row = await rowOf(id);

    const link = await makeLink(c.director.token, id);
    expect(link.status).toBe(201);
    expect(link.body.path).toMatch(/^\/offboarding\/download\//);
    expect(new Date(link.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
    const stored = await rowOf(id);
    expect(stored.downloadTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.downloadTokenHash).not.toContain(link.body.path.split('/').at(-1));

    const got = await download(link.body.path);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('application/octet-stream');
    expect(got.headers['cache-control']).toBe('no-store');
    expect(got.headers['content-disposition']).toContain(c.facility.code);
    expect(
      createHash('sha256')
        .update(got.body as Buffer)
        .digest('hex'),
    ).toBe(row.exportSha256);
    expect((await decrypt(got.body as Buffer))[0]).toMatchObject({ patients: 1 });

    // Once.
    const again = await download(link.body.path);
    expect(again.status).toBe(404);
    const after = await rowOf(id);
    expect(after.downloadedAt).not.toBeNull();
    expect(after.downloadTokenHash).toBeNull();
    expect(
      await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_EXPORT_DOWNLOADED),
    ).toHaveLength(1);
    const perPatient = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.action, AuditAction.FHIR_EXPORTED), eq(auditLogs.patientId, patient.id)),
      );
    expect(perPatient).toHaveLength(1);
    expect(perPatient[0]).toMatchObject({
      actorUserId: c.director.id,
      actorFacilityId: c.facility.id,
    });
    // The patient sees it in their access log.
    const log = await api()
      .get('/api/v1/portal/access-log')
      .set(bearer(await login(patientUser.email)));
    expect(log.body.items.map((e: { action: string }) => e.action)).toContain(
      AuditAction.FHIR_EXPORTED,
    );
    // The administrative audit lists the facility's steps by an administrator or the system, never
    // the director's or the per-patient entries.
    const adminAudit = await api()
      .get('/api/v1/admin/audit?category=billing&pageSize=100')
      .set(bearer(admin.token));
    const actions = (adminAudit.body.items as { action: string; resourceId: string }[])
      .filter((a) => a.resourceId === c.facility.id || a.resourceId === patient.id)
      .map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        AuditAction.FACILITY_OFFBOARDING_SCHEDULED,
        AuditAction.FACILITY_OFFBOARDING_EXPORT_READY,
      ]),
    );
    expect(actions).not.toContain(AuditAction.FACILITY_OFFBOARDING_EXPORT_DOWNLOADED);
    expect(actions).not.toContain(AuditAction.FHIR_EXPORTED);

    // A new link downloads it again; the 30 days still count from the first download.
    const second = await makeLink(c.director.token, id);
    expect((await download(second.body.path)).status).toBe(200);
    expect((await rowOf(id)).downloadedAt?.getTime()).toBe(after.downloadedAt!.getTime());
  });

  it('refuses expired links, unknown links and links of a director no longer active', async () => {
    const c = await customer();
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    expect((await download('/offboarding/download/not-a-token')).status).toBe(404);
    expect(
      (await download(`/offboarding/download/${c.director.id}.${'A'.repeat(43)}`)).status,
    ).toBe(404);
    const expired = await makeLink(c.director.token, id);
    await db
      .update(facilityOffboardings)
      .set({ downloadExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(facilityOffboardings.id, id));
    expect((await download(expired.body.path)).status).toBe(404);
    const disabled = await makeLink(c.director.token, id);
    await db.update(users).set({ isActive: false }).where(eq(users.id, c.director.id));
    expect((await download(disabled.body.path)).status).toBe(404);
    expect((await rowOf(id)).downloadedAt).toBeNull();
    expect(
      await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_EXPORT_DOWNLOADED),
    ).toHaveLength(0);
  });

  it('deletes the file 30 days after the download and keeps what it was', async () => {
    const c = await customer();
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    const link = await makeLink(c.director.token, id);
    await download(link.body.path);
    const before = await rowOf(id);
    const file = path.join(path.resolve(env.OFFBOARDING_EXPORT_DIR), before.exportPath!);
    await runOffboardingWorker(new Date(Date.now() + 29 * DAY), { facilityIds: [c.facility.id] });
    expect((await rowOf(id)).exportPath).toBe(before.exportPath);
    const run = await runOffboardingWorker(new Date(Date.now() + 31 * DAY), {
      facilityIds: [c.facility.id],
    });
    expect(run.filesDeleted).toBeGreaterThanOrEqual(1);
    const after = await rowOf(id);
    expect(after).toMatchObject({
      exportPath: null,
      exportStatus: 'READY',
      exportSha256: before.exportSha256,
      exportSizeBytes: before.exportSizeBytes,
    });
    await expect(stat(file)).rejects.toThrow();
    expect(await listedPatients(id)).toEqual([]);
    const view = await mine(c.director.token);
    expect(view.body.current.export.onServer).toBe(false);
    const gone = await makeLink(c.director.token, id);
    expect(gone.status).toBe(409);
  });

  it('marks a failed export, tells the directors and lets them start again', async () => {
    const c = await customer();
    const id = await scheduled(c);
    // A key the database takes but the age library cannot encrypt to (as if it changed).
    await db
      .update(facilityOffboardings)
      .set({ exportRecipient: 'age1qqqq', exportStatus: 'RUNNING' })
      .where(eq(facilityOffboardings.id, id));
    expect(await runPendingExports({ ids: [id] })).toBe(0);
    expect((await rowOf(id)).exportStatus).toBe('FAILED');
    expect((await notificationsOf(c.director.id)).some((n) => n.title.includes('failed'))).toBe(
      true,
    );
    const runs = await db.select().from(workerRuns).where(eq(workerRuns.worker, 'offboarding'));
    expect(runs.some((r) => !r.ok)).toBe(true);
    expect((await startExport(c.director.token, id)).status).toBe(202);
    await runPendingExports({ ids: [id] });
    expect((await rowOf(id)).exportStatus).toBe('READY');
    expect(await filesOf(id)).toEqual([(await rowOf(id)).exportPath]);
  });

  it('keeps an export being built through the job’s sweep, and downloads it afterwards', async () => {
    const c = await customer();
    const patient = await createPatient(c.facility.id);
    const id = await scheduled(c);
    expect((await startExport(c.director.token, id)).status).toBe(202);
    // Hold the build at its first patient, as a large facility's export runs for hours: another
    // connection locks a table every record is read from.
    const holder = await pool.connect();
    let building: Promise<number> | undefined;
    try {
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE allergies IN ACCESS EXCLUSIVE MODE');
      building = runPendingExports({ ids: [id] });
      for (let i = 0; i < 200 && !(await filesOf(id)).some((f) => f.endsWith('.partial')); i++) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const writing = await filesOf(id);
      expect(writing).toHaveLength(1);
      expect(writing[0]).toMatch(/\.ndjson\.age\.partial$/);
      expect((await rowOf(id)).exportStatus).toBe('RUNNING');
      // The job's sweep two hours into the build: nothing of a running export is touched.
      await sweepFiles(new Date(Date.now() + 2 * 3_600_000));
      expect(await filesOf(id)).toEqual(writing);
    } finally {
      await holder.query('COMMIT');
      holder.release();
    }
    expect(await building).toBe(1);
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'EXPORT_READY', exportStatus: 'READY' });
    // The sweep after the build keeps the finished export and its list of patients.
    await sweepFiles(new Date(Date.now() + 2 * 3_600_000));
    expect(await filesOf(id)).toEqual([row.exportPath]);
    const link = await makeLink(c.director.token, id);
    const got = await download(link.body.path);
    expect(got.status).toBe(200);
    expect(
      createHash('sha256')
        .update(got.body as Buffer)
        .digest('hex'),
    ).toBe(row.exportSha256);
    const perPatient = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.action, AuditAction.FHIR_EXPORTED), eq(auditLogs.patientId, patient.id)),
      );
    expect(perPatient).toHaveLength(1);
  });

  it('answers 410, never 500, when the file is gone, and leaves the link and the audit alone', async () => {
    const c = await customer();
    await createPatient(c.facility.id);
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    const link = await makeLink(c.director.token, id);
    await rm(path.join(exportDir(), (await rowOf(id)).exportPath!));
    const page = await api().get(`/api/v1${link.body.path}`).set('Accept-Language', 'en');
    expect(page.status).toBe(410);
    expect(page.text).toContain('The export is no longer on the server. Start a new one.');
    const gone = await download(link.body.path);
    expect(gone.status).toBe(410);
    const json = await api().post(`/api/v1${link.body.path}`).send({});
    expect(json.status).toBe(410);
    expect(json.body.error.message).toBe('The export is no longer on the server. Start a new one.');
    const row = await rowOf(id);
    expect(row.downloadTokenHash).not.toBeNull();
    expect(row.downloadedAt).toBeNull();
    expect(
      await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_EXPORT_DOWNLOADED),
    ).toHaveLength(0);
  });

  it('replaces the list of patients with a new export and forgets it with the file', async () => {
    const c = await customer();
    const first = await createPatient(c.facility.id);
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    expect(await listedPatients(id)).toEqual([first.id]);
    const second = await createPatient(c.facility.id);
    expect((await startExport(c.director.token, id)).status).toBe(202);
    // The list went with the export it described; the new one is listed once it is written.
    expect(await listedPatients(id)).toEqual([]);
    await runPendingExports({ ids: [id] });
    expect(await listedPatients(id)).toEqual([first.id, second.id].sort());
  });

  it('takes the patient list of an export built before into the database and sweeps old lists', async () => {
    const c = await customer();
    const patient = await createPatient(c.facility.id);
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    // As an export built before the list moved into the database: its ids in a file next to it.
    const name = (await rowOf(id)).exportPath!;
    await db
      .delete(facilityOffboardingExportPatients)
      .where(eq(facilityOffboardingExportPatients.offboardingId, id));
    const legacy = path.join(exportDir(), name.replace(/\.ndjson\.age$/, '.patients'));
    await writeFile(legacy, `${patient.id}\n`, { mode: 0o600 });
    // And the list of an export no offboarding refers to any more.
    const orphan = path.join(exportDir(), `${randomUUID()}-${Date.now()}.patients`);
    await writeFile(orphan, `${patient.id}\n`, { mode: 0o600 });
    const old = new Date(Date.now() - 2 * 3_600_000);
    await utimes(orphan, old, old);

    await sweepFiles();
    expect(await listedPatients(id)).toEqual([patient.id]);
    const left = await readdir(exportDir());
    expect(left).not.toContain(path.basename(legacy));
    expect(left).not.toContain(path.basename(orphan));
    expect(left).toContain(name);
    const link = await makeLink(c.director.token, id);
    expect((await download(link.body.path)).status).toBe(200);
    const perPatient = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.action, AuditAction.FHIR_EXPORTED), eq(auditLogs.patientId, patient.id)),
      );
    expect(perPatient).toHaveLength(1);
  });

  it('uses the link only with its page’s button: HEAD and GET change nothing', async () => {
    const c = await customer();
    const patient = await createPatient(c.facility.id);
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    const link = await makeLink(c.director.token, id);
    const before = await rowOf(id);
    const exported = () =>
      db
        .select()
        .from(auditLogs)
        .where(
          and(eq(auditLogs.action, AuditAction.FHIR_EXPORTED), eq(auditLogs.patientId, patient.id)),
        );

    // A link checker's HEAD.
    const head = await api().head(`/api/v1${link.body.path}`);
    expect(head.status).toBe(405);
    expect(head.headers.allow).toBe('GET, POST');
    // A mail scanner's (or a person's) GET: a page with the button, nothing downloaded.
    const page = await api().get(`/api/v1${link.body.path}`).set('Accept-Language', 'sr');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/^text\/html/);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect(page.headers['content-security-policy']).toContain("form-action 'self'");
    expect(page.text).toContain('<html lang="sr">');
    expect(page.text).toMatch(/<form method="post"[^>]*>/);
    expect(page.text).not.toContain(link.body.path.split('/').at(-1));
    const unknown = await api().get(
      `/api/v1/offboarding/download/${c.director.id}.${'A'.repeat(43)}`,
    );
    expect(unknown.status).toBe(404);
    expect(unknown.headers['content-type']).toMatch(/^text\/html/);
    expect(await rowOf(id)).toMatchObject({
      downloadTokenHash: before.downloadTokenHash,
      downloadExpiresAt: before.downloadExpiresAt,
      downloadedAt: null,
    });
    expect(
      await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_EXPORT_DOWNLOADED),
    ).toHaveLength(0);
    expect(await exported()).toHaveLength(0);

    // The button: a form sent from the page itself, whose no-referrer policy makes the browser
    // send Origin: null.
    const got = await download(link.body.path).set('Origin', 'null');
    expect(got.status).toBe(200);
    expect(got.headers['content-disposition']).toContain('attachment');
    expect(
      createHash('sha256')
        .update(got.body as Buffer)
        .digest('hex'),
    ).toBe(before.exportSha256);
    expect(await exported()).toHaveLength(1);
    // Once: pressing it again answers a page that says why, in the reader's language.
    const again = await download(link.body.path)
      .set('Accept', 'text/html')
      .set('Accept-Language', 'en');
    expect(again.status).toBe(404);
    expect(again.headers['content-type']).toMatch(/^text\/html/);
    expect((again.body as Buffer).toString()).toContain(
      'This download link is not valid: it was used, it expired or it never existed.',
    );
    expect(await exported()).toHaveLength(1);
  });

  it('removes the export when the request is withdrawn', async () => {
    const c = await customer();
    const id = await scheduled(c);
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    const name = (await rowOf(id)).exportPath!;
    expect((await withdrawByOperator(id)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const files = await readdir(path.resolve(env.OFFBOARDING_EXPORT_DIR));
    expect(files).not.toContain(name);
    expect((await rowOf(id)).exportPath).toBeNull();
    expect(await listedPatients(id)).toEqual([]);
  });
});

describe('closing', () => {
  it('needs the agreed date passed and a director’s confirmation, never automatically', async () => {
    const c = await customer();
    const id = await scheduled(c, addDays(today(), 3));
    const early = await close(id);
    expect(early.status).toBe(409);
    expect(early.body.error.details).toEqual(['END_NOT_PASSED', 'NOT_CONFIRMED']);
    const noPassword = await api()
      .post(`/api/v1/offboarding/${id}/confirm`)
      .set(bearer(c.director.token));
    expect(noPassword.status).toBe(401);
    const confirmed = await confirm(c.director.token, id);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.directorConfirmedAt).not.toBeNull();
    expect((await confirm(c.director.token, id)).status).toBe(409);
    expect(await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_CONFIRMED)).toHaveLength(
      1,
    );
    expect((await close(id)).body.error.details).toEqual(['END_NOT_PASSED']);
    // The job ends the subscription after the date, but never closes.
    await runOffboardingWorker(new Date(Date.now() + 10 * DAY), { facilityIds: [c.facility.id] });
    expect((await rowOf(id)).status).toBe('SCHEDULED');
    const [director] = await db.select().from(users).where(eq(users.id, c.director.id));
    expect(director!.isActive).toBe(true);

    const unconfirmed = await customer();
    const other = await scheduled(unconfirmed, addDays(today(), -1));
    expect((await close(other)).body.error.details).toEqual(['NOT_CONFIRMED']);
    const request = await customer();
    const asked = await ask(request.director.token);
    expect((await confirm(request.director.token, asked.body.id)).status).toBe(409);
  });

  it('disables staff accounts only and keeps every patient record (closing)', async () => {
    const c = await customer();
    const colleague = await account('DOCTOR', c.facility.id);
    const patientUser = await createUser('PATIENT');
    const patient = await createPatient(c.facility.id, {
      userId: patientUser.id,
      doctorId: c.doctor.id,
    });
    const outside = await customer();
    const [lab] = await db
      .insert(integrationClients)
      .values({
        name: 'Laboratory',
        facilityId: c.facility.id,
        apiKeyHash: createHash('sha256').update(randomUUID()).digest('hex'),
        apiKeyPrefix: 'lab_test',
      })
      .returning();
    const id = await scheduled(c, addDays(today(), -1));
    await startExport(c.director.token, id);
    await runPendingExports({ ids: [id] });
    const exportName = (await rowOf(id)).exportPath!;
    expect((await confirm(c.director.token, id)).status).toBe(200);

    const noPassword = await api()
      .post(`/api/v1/admin/offboardings/${id}/close`)
      .set(bearer(admin.token));
    expect(noPassword.status).toBe(401);
    const refused = await withAuditRefused(AuditAction.FACILITY_OFFBOARDING_CLOSED, () =>
      close(id),
    );
    expect(refused.status).toBe(500);
    expect((await rowOf(id)).status).toBe('EXPORT_READY');
    const [stillActive] = await db.select().from(users).where(eq(users.id, c.doctor.id));
    expect(stillActive!.isActive).toBe(true);

    const closed = await close(id);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ status: 'CLOSED', facilityActive: false });
    const staff = await db
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(inArray(users.id, [c.director.id, c.doctor.id, colleague.id]));
    expect(staff.every((u) => !u.isActive)).toBe(true);
    const open = await db
      .select()
      .from(refreshTokens)
      .where(
        and(inArray(refreshTokens.userId, [c.doctor.id, colleague.id]), sql`revoked_at IS NULL`),
      );
    expect(open).toHaveLength(0);
    expect((await api().get('/api/v1/auth/me').set(bearer(c.doctor.token))).status).toBe(401);
    const [facility] = await db.select().from(facilities).where(eq(facilities.id, c.facility.id));
    expect(facility!.isActive).toBe(false);
    const [connection] = await db
      .select()
      .from(integrationClients)
      .where(eq(integrationClients.id, lab!.id));
    expect(connection!.isActive).toBe(false);
    const [entry] = await auditsOf(c.facility.id, AuditAction.FACILITY_OFFBOARDING_CLOSED);
    expect(entry!.metadata).toMatchObject({
      accountsDisabled: 3,
      connectionsDisabled: 1,
    });
    expect(
      (await notificationsOf(ministry.id)).some(
        (n) =>
          n.title.includes(c.facility.name) && n.link === `/ministry/facilities/${c.facility.id}`,
      ),
    ).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(await readdir(path.resolve(env.OFFBOARDING_EXPORT_DIR))).not.toContain(exportName);
    expect((await rowOf(id)).exportPath).toBeNull();
    expect(await listedPatients(id)).toEqual([]);

    // Patients and their records stay: the account, the record, the portal.
    const [portal] = await db.select().from(users).where(eq(users.id, patientUser.id));
    expect(portal!.isActive).toBe(true);
    const [record] = await db.select().from(patients).where(eq(patients.id, patient.id));
    expect(record).toMatchObject({ primaryFacilityId: c.facility.id, mergedIntoId: null });
    const patientToken = await login(patientUser.email);
    const own = await api()
      .get(`/api/v1/fhir/Patient/${patient.id}/$everything`)
      .set(bearer(patientToken));
    expect(own.status).toBe(200);
    // Another facility's staff, and the facility leaving nothing else behind.
    expect((await api().get('/api/v1/auth/me').set(bearer(outside.doctor.token))).status).toBe(200);
    expect((await close(id)).status).toBe(409);
    expect((await mine(c.director.token)).status).toBe(401);
  });
});
