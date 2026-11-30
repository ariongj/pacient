import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import {
  auditLogs,
  emailOutbox,
  notifications,
  platformSettings,
  subscriptionChangeRequests,
  subscriptionEvents,
  subscriptions,
} from '../src/db/schema.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import { api, bearer, createFacility, createUser, createWorld, login } from './helpers.js';

/**
 * Directors ask, the operator decides (subscription_change_requests): one pending request per
 * kind, withdrawn while pending, approved through the administrator's own subscription logic in
 * one transaction with its audit, or declined with a reason; directors are told of the decision.
 * Every facility here is this file's own; administrators of other files share the database.
 */

const SEATS_USED =
  'This facility has used all the staff accounts (seats) of its subscription. Disable an account or ask for more seats.';
const PENDING_EXISTS =
  'A request of this kind is already waiting for the service operator. Withdraw it to ask again.';

let w: Awaited<ReturnType<typeof createWorld>>;
let admin: { id: string; token: string };
let secondDirector: { id: string; token: string };
let clinic: { id: string; name: string };
let hospital: { id: string; name: string };
let retired: { id: string };

const code = (prefix: string) => `${prefix}-${randomUUID().slice(0, 6)}`.toUpperCase();
const adminPost = (path: string, body: Record<string, unknown> = {}) =>
  api().post(`/api/v1/admin${path}`).set(bearer(admin.token)).send(body);
const adminGet = (path: string) => api().get(`/api/v1/admin${path}`).set(bearer(admin.token));
const ask = (token: string, body: Record<string, unknown>) =>
  api().post('/api/v1/subscription/change-requests').set(bearer(token)).send(body);
const mine = (token: string) =>
  api().get('/api/v1/subscription/change-requests').set(bearer(token));
const withdraw = (token: string, id: string) =>
  api().post(`/api/v1/subscription/change-requests/${id}/withdraw`).set(bearer(token)).send({});
const approve = (id: string, body: Record<string, unknown> = {}) =>
  adminPost(`/change-requests/${id}/approve`, body);
const decline = (id: string, body: Record<string, unknown>) =>
  adminPost(`/change-requests/${id}/decline`, body);

const subOf = async (facilityId: string) =>
  (await db.select().from(subscriptions).where(eq(subscriptions.facilityId, facilityId)))[0]!;
const requestRow = async (id: string) =>
  (
    await db.select().from(subscriptionChangeRequests).where(eq(subscriptionChangeRequests.id, id))
  )[0]!;
const auditsOf = (action: string, requestId: string) =>
  db
    .select()
    .from(auditLogs)
    .where(
      and(eq(auditLogs.action, action), sql`${auditLogs.metadata}->>'requestId' = ${requestId}`),
    );
const eventsOf = (subscriptionId: string) =>
  db
    .select()
    .from(subscriptionEvents)
    .where(eq(subscriptionEvents.subscriptionId, subscriptionId))
    .orderBy(asc(subscriptionEvents.createdAt));
const titlesOf = async (userId: string) =>
  (await db.select().from(notifications).where(eq(notifications.userId, userId))).map((n) => ({
    title: n.title,
    link: n.link,
  }));

/** Makes the database refuse audit rows of one action: the change must be rolled back with it. */
async function withAuditRefused<T>(action: string, fn: () => Promise<T>) {
  await db.execute(
    sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_audit_changes() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = '${action}' THEN RAISE EXCEPTION 'audit refused (test)'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`),
  );
  await db.execute(
    sql.raw(`CREATE TRIGGER test_refuse_audit_changes BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION test_refuse_audit_changes()`),
  );
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw('DROP TRIGGER IF EXISTS test_refuse_audit_changes ON audit_logs'));
    await db.execute(sql.raw('DROP FUNCTION IF EXISTS test_refuse_audit_changes()'));
  }
}

/** A facility of its own with an active director, and (unless `none`) a subscription. */
async function customer(subscription: Record<string, unknown> | 'none' = {}) {
  const facility = await createFacility();
  const director = await createUser('DIRECTOR', facility.id);
  const token = await login(director.email);
  if (subscription !== 'none') {
    const res = await adminPost(`/organizations/${facility.id}/subscription`, {
      planId: clinic.id,
      billingCycle: 'MONTHLY',
      trial: false,
      ...subscription,
    });
    expect(res.status).toBe(201);
  }
  return { facility, director, token };
}

beforeAll(async () => {
  w = await createWorld();
  const a = await createUser('ADMIN');
  admin = { id: a.id, token: await login(a.email) };
  const d2 = await createUser('DIRECTOR', w.facility.id);
  secondDirector = { id: d2.id, token: await login(d2.email) };
  // Invoices need the operator's details; set what this file relies on, whatever others left.
  await db
    .update(platformSettings)
    .set({
      operatorName: 'Operator Test SH.P.K.',
      operatorAddress: 'Rr. Test 1, Prishtinë',
      operatorFiscalNumber: '810000001',
      operatorVatNumber: '330000001',
      operatorIban: 'XK051212012345678906',
      vatRateBp: 1800,
      paymentTermsDays: 14,
      trialDays: 30,
      graceDays: 30,
    })
    .where(eq(platformSettings.id, 1));
  const plan = async (name: string, monthly: number, seatLimit: number | null, isActive = true) =>
    (
      await adminPost('/plans', {
        code: code(name),
        name: `${name} ${randomUUID().slice(0, 4)}`,
        monthlyPriceCents: monthly,
        yearlyPriceCents: monthly * 10,
        seatLimit,
        isActive,
        sortOrder: 900,
      })
    ).body;
  clinic = await plan('Clinic', 14_900, 40);
  hospital = await plan('Hospital', 99_000, null);
  retired = await plan('Retired', 9_900, 10, false);
  const res = await adminPost(`/organizations/${w.facility.id}/subscription`, {
    planId: clinic.id,
    billingCycle: 'MONTHLY',
    trial: false,
  });
  expect(res.status).toBe(201);
});

describe('access', () => {
  it('lets only directors ask, for their own facility, and only administrators decide', async () => {
    expect((await api().get('/api/v1/subscription/change-requests')).status).toBe(401);
    for (const token of [w.tokens.doctor, w.tokens.nurse, w.tokens.ministry, w.tokens.patient]) {
      expect((await mine(token)).status).toBe(403);
      expect((await ask(token, { kind: 'SEATS', seats: 50 })).status).toBe(403);
      expect((await api().get('/api/v1/subscription/plans').set(bearer(token))).status).toBe(403);
    }
    expect((await mine(admin.token)).status).toBe(403);
    for (const token of [w.tokens.director, w.tokens.otherDirector, w.tokens.ministry]) {
      expect((await api().get('/api/v1/admin/change-requests').set(bearer(token))).status).toBe(
        403,
      );
      expect(
        (
          await api()
            .post(`/api/v1/admin/change-requests/${randomUUID()}/approve`)
            .set(bearer(token))
            .send({})
        ).status,
      ).toBe(403);
    }
  });
});

describe('the plan comparison', () => {
  it('lists the active plans with prices and seats, the current one marked', async () => {
    const res = await api().get('/api/v1/subscription/plans').set(bearer(w.tokens.director));
    expect(res.status).toBe(200);
    const byId = new Map(res.body.items.map((p: { id: string }) => [p.id, p]));
    expect(byId.get(clinic.id)).toMatchObject({
      monthlyPriceCents: 14_900,
      yearlyPriceCents: 149_000,
      seatLimit: 40,
      current: true,
    });
    expect(byId.get(hospital.id)).toMatchObject({ seatLimit: null, current: false });
    // A plan no longer offered is not offered to directors...
    expect(byId.has(retired.id)).toBe(false);
  });

  it('keeps a facility’s own plan in the comparison when it is no longer offered', async () => {
    const c = await customer();
    // Subscribed to a plan that was withdrawn from the catalogue later.
    await db
      .update(subscriptions)
      .set({ planId: retired.id })
      .where(eq(subscriptions.facilityId, c.facility.id));
    const res = await api().get('/api/v1/subscription/plans').set(bearer(c.token));
    const own = res.body.items.find((p: { id: string }) => p.id === retired.id);
    expect(own).toMatchObject({ current: true, isActive: false });
  });
});

describe('asking', () => {
  it('needs a subscription', async () => {
    const c = await customer('none');
    const res = await ask(c.token, { kind: 'SEATS', seats: 50 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'Your facility has no subscription yet. Contact the service operator.',
    );
  });

  it('validates each kind of request, and a cancellation needs a reason', async () => {
    const t = w.tokens.director;
    expect((await ask(t, { kind: 'PLAN' })).status).toBe(400);
    expect((await ask(t, { kind: 'SEATS', seats: 0 })).status).toBe(400);
    expect((await ask(t, { kind: 'SEATS', seats: 1.5 })).status).toBe(400);
    expect((await ask(t, { kind: 'CYCLE', cycle: 'WEEKLY' })).status).toBe(400);
    expect((await ask(t, { kind: 'CANCEL' })).status).toBe(400);
    expect((await ask(t, { kind: 'CANCEL', note: 'no' })).status).toBe(400);
    expect((await ask(t, { kind: 'OTHER' })).status).toBe(400);
    expect((await ask(t, { kind: 'SEATS', seats: 50, note: 'x'.repeat(1001) })).status).toBe(400);
  });

  it('refuses a note that names a patient', async () => {
    const res = await ask(w.tokens.director, {
      kind: 'SEATS',
      seats: 60,
      note: 'For the ward of patient 1234567890',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('Do not include patient information');
  });

  it('refuses a change that is not possible now, saying why', async () => {
    const c = await customer();
    const cases: [Record<string, unknown>, string][] = [
      [
        { kind: 'SEATS', seats: 40 },
        'The subscription already has at least the requested number of staff accounts.',
      ],
      [{ kind: 'PLAN', planId: clinic.id }, 'The subscription is already on the requested plan.'],
      [{ kind: 'PLAN', planId: retired.id }, 'The requested plan is no longer offered.'],
      [{ kind: 'PLAN', planId: randomUUID() }, 'The requested plan is no longer offered.'],
      [
        { kind: 'CYCLE', cycle: 'MONTHLY' },
        'The subscription already renews with the requested billing cycle.',
      ],
      [
        { kind: 'REACTIVATE' },
        'The subscription is neither suspended nor cancelled at the end of the period, so there is nothing to reactivate.',
      ],
    ];
    for (const [body, message] of cases) {
      const res = await ask(c.token, body);
      expect(res.status, JSON.stringify(body)).toBe(409);
      expect(res.body.error.message).toBe(message);
    }
    const none = await db
      .select()
      .from(subscriptionChangeRequests)
      .where(eq(subscriptionChangeRequests.facilityId, c.facility.id));
    expect(none).toEqual([]);
  });

  it('records the request, audited with what was asked but never the note', async () => {
    const res = await ask(w.tokens.director, {
      kind: 'SEATS',
      seats: 55,
      note: 'The new outpatient wing opens in January.',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'SEATS',
      payload: { seats: 55 },
      status: 'PENDING',
      note: 'The new outpatient wing opens in January.',
      requestedBy: { id: w.users.director.id },
      decidedAt: null,
      byOperator: false,
    });
    const [audited] = await auditsOf(AuditAction.SUBSCRIPTION_CHANGE_REQUESTED, res.body.id);
    expect(audited).toMatchObject({
      actorUserId: w.users.director.id,
      actorFacilityId: w.facility.id,
      resourceType: 'subscription',
      resourceId: (await subOf(w.facility.id)).id,
    });
    expect(audited!.metadata).toEqual({
      facilityId: w.facility.id,
      requestId: res.body.id,
      kind: 'SEATS',
      seats: 55,
    });
    // The other directors of the facility see it; another facility's director does not.
    expect(
      (await mine(secondDirector.token)).body.items.map((r: { id: string }) => r.id),
    ).toContain(res.body.id);
    expect(
      (await mine(w.tokens.otherDirector)).body.items.map((r: { id: string }) => r.id),
    ).not.toContain(res.body.id);
    await withdraw(w.tokens.director, res.body.id);
  });

  it('allows one pending request per kind, also when two arrive at once', async () => {
    const c = await customer();
    const first = await ask(c.token, { kind: 'SEATS', seats: 45 });
    expect(first.status).toBe(201);
    const again = await ask(c.token, { kind: 'SEATS', seats: 48 });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe(PENDING_EXISTS);
    // Another kind may be pending at the same time.
    expect((await ask(c.token, { kind: 'CYCLE', cycle: 'YEARLY' })).status).toBe(201);

    const d = await customer();
    const both = await Promise.all([
      ask(d.token, { kind: 'PLAN', planId: hospital.id }),
      ask(d.token, { kind: 'PLAN', planId: hospital.id }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(both.find((r) => r.status === 409)!.body.error.message).toBe(PENDING_EXISTS);
  });

  it('never restricts anything while pending (H74)', async () => {
    const c = await customer();
    expect(
      (await ask(c.token, { kind: 'CANCEL', note: 'We are merging with another facility.' }))
        .status,
    ).toBe(201);
    const invited = await api()
      .post('/api/v1/staff/invitations')
      .set(bearer(c.token))
      .send({
        role: 'RECEPTION',
        fullName: 'Front Desk',
        email: `desk-${randomUUID()}@test.local`,
      });
    expect(invited.status).toBe(201);
    expect((await api().get('/api/v1/auth/me').set(bearer(c.token))).status).toBe(200);
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(false);
  });

  it('is not recorded when its audit entry cannot be written (H76)', async () => {
    const c = await customer();
    const res = await withAuditRefused(AuditAction.SUBSCRIPTION_CHANGE_REQUESTED, () =>
      ask(c.token, { kind: 'SEATS', seats: 50 }),
    );
    expect(res.status).toBe(500);
    const rows = await db
      .select()
      .from(subscriptionChangeRequests)
      .where(eq(subscriptionChangeRequests.facilityId, c.facility.id));
    expect(rows).toEqual([]);
  });
});

describe('withdrawing', () => {
  it('stays pending when its audit entry cannot be written (H76)', async () => {
    const c = await customer();
    const asked = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
    const res = await withAuditRefused(AuditAction.SUBSCRIPTION_CHANGE_WITHDRAWN, () =>
      withdraw(c.token, asked.id),
    );
    expect(res.status).toBe(500);
    expect((await requestRow(asked.id)).status).toBe('PENDING');
  });

  it('is for the facility’s directors, once, while pending, audited', async () => {
    const res = await ask(w.tokens.director, { kind: 'CYCLE', cycle: 'YEARLY' });
    expect(res.status).toBe(201);
    const id = res.body.id;
    expect((await withdraw(w.tokens.otherDirector, id)).status).toBe(404);
    expect((await withdraw(w.tokens.doctor, id)).status).toBe(403);
    // Any director of the facility may withdraw it, also one who did not ask.
    const done = await withdraw(secondDirector.token, id);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      status: 'WITHDRAWN',
      decidedBy: { id: secondDirector.id },
      byOperator: false,
    });
    expect(await requestRow(id)).toMatchObject({
      status: 'WITHDRAWN',
      decidedById: secondDirector.id,
      decisionNote: null,
    });
    const [audited] = await auditsOf(AuditAction.SUBSCRIPTION_CHANGE_WITHDRAWN, id);
    expect(audited).toMatchObject({ actorUserId: secondDirector.id, resourceType: 'subscription' });
    const again = await withdraw(w.tokens.director, id);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('This request was withdrawn.');
    expect((await approve(id)).status).toBe(409);
    // Withdrawn, the kind may be asked again.
    const next = await ask(w.tokens.director, { kind: 'CYCLE', cycle: 'YEARLY' });
    expect(next.status).toBe(201);
    await withdraw(w.tokens.director, next.body.id);
  });
});

describe('the operator’s queue', () => {
  it('lists pending requests, the oldest first, with counts and filters', async () => {
    const c = await customer();
    const older = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
    const newer = (await ask(c.token, { kind: 'PLAN', planId: hospital.id })).body;
    const res = await adminGet(`/change-requests?facilityId=${c.facility.id}`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((r: { id: string }) => r.id)).toEqual([older.id, newer.id]);
    expect(res.body.pending).toBe(2);
    expect(res.body.items[1]).toMatchObject({
      facility: { id: c.facility.id, name: c.facility.name },
      kind: 'PLAN',
      planName: hospital.name,
      requestedBy: { id: c.director.id, fullName: c.director.fullName },
    });
    await decline(older.id, { note: 'Please ask again with the number of wards.' });
    const pending = await adminGet(`/change-requests?facilityId=${c.facility.id}`);
    expect(pending.body.items.map((r: { id: string }) => r.id)).toEqual([newer.id]);
    const all = await adminGet(`/change-requests?facilityId=${c.facility.id}&status=ALL`);
    expect(all.body.items.map((r: { id: string }) => r.id)).toEqual([newer.id, older.id]);
    expect(all.body.total).toBe(2);
    expect(all.body.pending).toBe(1);
    const declined = await adminGet(`/change-requests?facilityId=${c.facility.id}&status=DECLINED`);
    expect(declined.body.items[0]).toMatchObject({
      id: older.id,
      status: 'DECLINED',
      decidedBy: { id: admin.id },
      decisionNote: 'Please ask again with the number of wards.',
    });
    // Over every facility, the count includes this one's.
    expect((await adminGet('/change-requests')).body.pending).toBeGreaterThanOrEqual(1);
    expect((await adminGet('/change-requests?status=SOMETHING')).status).toBe(400);
  });
});

describe('approving', () => {
  it('applies more seats with the history and audit, and tells every director', async () => {
    const s = await subOf(w.facility.id);
    const asked = (await ask(w.tokens.director, { kind: 'SEATS', seats: 60, note: 'New wing.' }))
      .body;
    const res = await approve(asked.id, { note: 'Agreed by phone on Monday.' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'APPROVED',
      decidedBy: { id: admin.id },
      decisionNote: 'Agreed by phone on Monday.',
    });
    expect((await subOf(w.facility.id)).seats).toBe(60);
    const seatsChanged = (await eventsOf(s.id)).filter((e) => e.type === 'SEATS_CHANGED').at(-1)!;
    expect(seatsChanged).toMatchObject({
      actorId: admin.id,
      note: 'Agreed by phone on Monday.',
      data: expect.objectContaining({ from: null, to: 60 }),
    });
    const [approved] = await auditsOf(AuditAction.SUBSCRIPTION_CHANGE_APPROVED, asked.id);
    expect(approved).toMatchObject({ actorUserId: admin.id, resourceId: s.id });
    expect(approved!.metadata).toMatchObject({ kind: 'SEATS', seats: 60 });
    const [changed] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.SUBSCRIPTION_CHANGED),
          eq(auditLogs.resourceId, s.id),
          eq(auditLogs.actorUserId, admin.id),
          sql`${auditLogs.metadata}->>'seats' = '60'`,
        ),
      );
    expect(changed).toBeDefined();
    const title = 'The service operator approved your facility’s request for more staff accounts';
    for (const id of [w.users.director.id, secondDirector.id]) {
      expect(await titlesOf(id)).toContainEqual({
        title,
        link: '/director/subscription#change-requests',
      });
    }
    expect(await titlesOf(w.users.otherDirector.id)).not.toContainEqual(
      expect.objectContaining({ title }),
    );
    // Important: e-mailed to directors who get the important notifications.
    const mails = await db
      .select()
      .from(emailOutbox)
      .where(
        and(eq(emailOutbox.userId, w.users.director.id), eq(emailOutbox.template, 'notification')),
      );
    expect(mails.length).toBeGreaterThan(0);
    // The directors' view names the operator, not the administrator.
    const view = (await mine(w.tokens.director)).body.items.find(
      (r: { id: string }) => r.id === asked.id,
    );
    expect(view).toMatchObject({ status: 'APPROVED', byOperator: true, decidedBy: null });
    expect(JSON.stringify(view)).not.toContain(admin.id);
    // Decided once.
    expect((await approve(asked.id)).status).toBe(409);
    expect((await decline(asked.id, { note: 'Changed my mind.' })).status).toBe(409);
    expect((await withdraw(w.tokens.director, asked.id)).status).toBe(409);
  });

  it('rolls everything back when the audit cannot be written (H76)', async () => {
    const c = await customer();
    const asked = (await ask(c.token, { kind: 'SEATS', seats: 70 })).body;
    const before = await subOf(c.facility.id);
    const res = await withAuditRefused(AuditAction.SUBSCRIPTION_CHANGE_APPROVED, () =>
      approve(asked.id),
    );
    expect(res.status).toBe(500);
    expect((await subOf(c.facility.id)).seats).toBe(before.seats);
    expect((await requestRow(asked.id)).status).toBe('PENDING');
    expect((await eventsOf(before.id)).some((e) => e.type === 'SEATS_CHANGED')).toBe(false);
    expect(await titlesOf(c.director.id)).not.toContainEqual(
      expect.objectContaining({
        title: 'The service operator approved your facility’s request for more staff accounts',
      }),
    );
    expect((await approve(asked.id)).status).toBe(200);
  });

  it('changes the plan, and refuses once the plan is no longer offered', async () => {
    const c = await customer();
    const asked = (await ask(c.token, { kind: 'PLAN', planId: hospital.id })).body;
    expect((await approve(asked.id)).status).toBe(200);
    const s = await subOf(c.facility.id);
    expect(s.planId).toBe(hospital.id);
    expect(s.priceCents).toBe(99_000);
    expect((await eventsOf(s.id)).map((e) => e.type)).toContain('PLAN_CHANGED');

    const d = await customer();
    const extra = await adminPost('/plans', {
      code: code('Extra'),
      name: 'Extra',
      monthlyPriceCents: 19_900,
      yearlyPriceCents: 199_000,
      seatLimit: 60,
    });
    const second = (await ask(d.token, { kind: 'PLAN', planId: extra.body.id })).body;
    await api()
      .patch(`/api/v1/admin/plans/${extra.body.id}`)
      .set(bearer(admin.token))
      .send({ isActive: false });
    const refused = await approve(second.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe('The requested plan is no longer offered.');
    expect((await requestRow(second.id)).status).toBe('PENDING');
    expect((await subOf(d.facility.id)).planId).toBe(clinic.id);
    // The administrator declines it with that reason; the directors are told.
    expect((await decline(second.id, {})).status).toBe(400);
    expect((await decline(second.id, { note: 'no' })).status).toBe(400);
    const declined = await decline(second.id, { note: 'This plan is no longer offered.' });
    expect(declined.status).toBe(200);
    expect(declined.body).toMatchObject({ status: 'DECLINED' });
    expect((await auditsOf(AuditAction.SUBSCRIPTION_CHANGE_DECLINED, second.id)).length).toBe(1);
    expect(await titlesOf(d.director.id)).toContainEqual({
      title: 'The service operator declined your facility’s request to change the plan',
      link: '/director/subscription#change-requests',
    });
    const view = (await mine(d.token)).body.items.find((r: { id: string }) => r.id === second.id);
    expect(view).toMatchObject({
      status: 'DECLINED',
      byOperator: true,
      decisionNote: 'This plan is no longer offered.',
    });
  });

  it('schedules a new billing cycle for the renewal', async () => {
    const c = await customer();
    const asked = (await ask(c.token, { kind: 'CYCLE', cycle: 'YEARLY' })).body;
    expect((await approve(asked.id)).status).toBe(200);
    const s = await subOf(c.facility.id);
    expect(s).toMatchObject({
      billingCycle: 'MONTHLY',
      nextBillingCycle: 'YEARLY',
      nextPriceCents: 149_000,
    });
  });

  it('cancels at the end of the period with the director’s reason', async () => {
    const c = await customer();
    const asked = (
      await ask(c.token, { kind: 'CANCEL', note: 'We are merging with another facility.' })
    ).body;
    expect((await approve(asked.id)).status).toBe(200);
    const s = await subOf(c.facility.id);
    expect(s).toMatchObject({ status: 'ACTIVE', cancelAtPeriodEnd: true });
    const scheduled = (await eventsOf(s.id)).find((e) => e.type === 'CANCELLATION_SCHEDULED');
    expect(scheduled).toMatchObject({
      actorId: admin.id,
      note: 'We are merging with another facility.',
    });
    // Asked again while scheduled: nothing to cancel any more.
    const again = await ask(c.token, { kind: 'CANCEL', note: 'Still merging, as agreed.' });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('The cancellation is already scheduled');
    // Reactivating it withdraws the cancellation.
    const back = (await ask(c.token, { kind: 'REACTIVATE', note: 'The merger was called off.' }))
      .body;
    expect((await approve(back.id)).status).toBe(200);
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(false);
    expect((await eventsOf(s.id)).map((e) => e.type)).toContain('CANCELLATION_WITHDRAWN');
  });

  it('reactivates a suspended subscription', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    expect(
      (await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Contract under review.' }))
        .status,
    ).toBe(200);
    // A suspended subscription cannot be cancelled at the end of the period.
    const cancel = await ask(c.token, { kind: 'CANCEL', note: 'We want to leave at once.' });
    expect(cancel.status).toBe(409);
    const asked = (await ask(c.token, { kind: 'REACTIVATE' })).body;
    expect((await approve(asked.id)).status).toBe(200);
    const after = await subOf(c.facility.id);
    expect(after.status).toBe('ACTIVE');
    expect(after.suspendedAt).toBeNull();
    expect((await eventsOf(s.id)).map((e) => e.type)).toContain('REACTIVATED');
  });

  it('refuses a change the status no longer allows, saying why', async () => {
    // Suspended after the director asked to cancel at the end of the period.
    const c = await customer();
    const s = await subOf(c.facility.id);
    const cancel = (await ask(c.token, { kind: 'CANCEL', note: 'We are closing the clinic.' }))
      .body;
    const cycle = (await ask(c.token, { kind: 'CYCLE', cycle: 'YEARLY' })).body;
    await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Contract under review.' });
    const refused = await approve(cancel.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'A suspended subscription cannot be cancelled at the end of the period. Contact the service operator.',
    );
    expect((await requestRow(cancel.id)).status).toBe('PENDING');
    // Ended meanwhile: nothing can be changed.
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: false,
      reason: 'Ended by agreement.',
    });
    const ended = await approve(cycle.id);
    expect(ended.status).toBe(409);
    expect(ended.body.error.message).toBe(
      'The subscription has ended, so it can no longer be changed.',
    );
    expect((await subOf(c.facility.id)).nextBillingCycle).toBeNull();
  });

  it('does not reactivate a subscription whose cancellation date has passed', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Unpaid and under review.' });
    const asked = (await ask(c.token, { kind: 'REACTIVATE' })).body;
    expect(asked.status).toBe('PENDING');
    // The period ends before the operator decides.
    await db
      .update(subscriptions)
      .set({
        currentPeriodStart: new Date(Date.now() - 31 * 86_400_000),
        currentPeriodEnd: new Date(Date.now() - 60_000),
      })
      .where(eq(subscriptions.id, s.id));
    const refused = await approve(asked.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'The cancellation date has passed: the subscription ends as scheduled and cannot be reactivated.',
    );
    expect((await subOf(c.facility.id)).status).toBe('SUSPENDED');
  });

  it('answers 404 for an unknown request', async () => {
    expect((await approve(randomUUID())).status).toBe(404);
    expect((await decline(randomUUID(), { note: 'Not possible now.' })).status).toBe(404);
  });
});

describe('the administrative audit', () => {
  it('lists the operator’s decisions, not the directors’ requests', async () => {
    const c = await customer();
    const asked = (await ask(c.token, { kind: 'SEATS', seats: 41 })).body;
    await decline(asked.id, { note: 'Use the seats you have first.' });
    const res = await adminGet('/audit?category=billing&pageSize=100');
    expect(res.status).toBe(200);
    const actions = res.body.items
      .filter(
        (a: { metadata: { requestId?: string } | null }) => a.metadata?.requestId === asked.id,
      )
      .map((a: { action: string }) => a.action);
    expect(actions).toEqual([AuditAction.SUBSCRIPTION_CHANGE_DECLINED]);
  });
});

describe('the seat limit on staff invitations', () => {
  it('answers with the message the invitation form links to "Request more seats"', async () => {
    const c = await customer({ seats: 1 });
    const invite = () =>
      api()
        .post('/api/v1/staff/invitations')
        .set(bearer(c.token))
        .send({
          role: 'RECEPTION',
          fullName: 'Desk Two',
          email: `desk-${randomUUID()}@test.local`,
        });
    const full = await invite();
    expect(full.status).toBe(409);
    expect(full.body.error.message).toBe(SEATS_USED);
    const asked = (await ask(c.token, { kind: 'SEATS', seats: 2 })).body;
    expect((await approve(asked.id)).status).toBe(200);
    expect((await invite()).status).toBe(201);
  });
});
