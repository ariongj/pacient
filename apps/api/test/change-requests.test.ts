import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import {
  auditLogs,
  emailOutbox,
  invoices,
  notifications,
  platformSettings,
  subscriptionChangeRequests,
  subscriptionEvents,
  subscriptions,
} from '../src/db/schema.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import { localDate } from '../src/modules/scheduling/time.js';
import {
  lastDayOf,
  runSubscriptionLifecycle,
} from '../src/modules/subscriptions/subscriptions.service.js';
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
/** The decision note of a request the system closed, per reason. */
const CLOSED_NOTES = {
  ENDED: 'Closed without a decision: the subscription it was asked for has ended.',
  RESTARTED:
    'Closed without a decision: a new subscription was started in place of the one it was asked for. Ask again if the change is still needed.',
  OFFBOARDING:
    'Closed without a decision: the end of the service for your facility is agreed. Contact the service operator about any change.',
  DONE_BY_OPERATOR:
    'Closed without a decision: the service operator has changed this part of the subscription directly since. Ask again if a change is still needed.',
};
const CLOSED = 'This request was closed without a decision.';
const END_AGREED =
  'The end of the service for your facility is agreed, so its subscription is no longer changed on request. Contact the service operator.';
const REQUESTS_LINK = '/director/subscription#change-requests';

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
/** Closed by the system with the note of `reason`: no one decided it. */
const closedAs = (reason: keyof typeof CLOSED_NOTES) => ({
  status: 'CLOSED',
  decidedById: null,
  decidedAt: expect.any(Date),
  decisionNote: CLOSED_NOTES[reason],
});
/** A request as it was stored before the request recorded what reactivating meant. */
async function oldRequest(
  c: { facility: { id: string }; director: { id: string } },
  kind: 'REACTIVATE' | 'SEATS',
  payload: Record<string, unknown> = {},
) {
  const [row] = await db
    .insert(subscriptionChangeRequests)
    .values({
      facilityId: c.facility.id,
      subscriptionId: (await subOf(c.facility.id)).id,
      requestedById: c.director.id,
      kind,
      payload,
    })
    .returning();
  return row!;
}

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
    // Ended meanwhile: the requests are closed with the contract, and nothing can be changed.
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: false,
      reason: 'Ended by agreement.',
    });
    const ended = await approve(cycle.id);
    expect(ended.status).toBe(409);
    expect(ended.body.error.message).toBe(CLOSED);
    expect(await requestRow(cycle.id)).toMatchObject(closedAs('ENDED'));
    expect((await subOf(c.facility.id)).nextBillingCycle).toBeNull();
    // One left waiting from before requests were closed with the contract is refused all the same.
    const left = await oldRequest(c, 'SEATS', { seats: 50 });
    const refusedEnded = await approve(left.id);
    expect(refusedEnded.status).toBe(409);
    expect(refusedEnded.body.error.message).toBe(
      'The subscription has ended, so it can no longer be changed.',
    );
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

describe('reactivating asks for one thing', () => {
  it('records what the director asked: to lift the suspension or to withdraw the cancellation', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Contract under review.' });
    const lift = await ask(c.token, { kind: 'REACTIVATE' });
    expect(lift.status).toBe(201);
    expect(lift.body.payload).toEqual({ action: 'LIFT_SUSPENSION' });

    const d = await customer();
    await adminPost(`/subscriptions/${(await subOf(d.facility.id)).id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    const back = await ask(d.token, { kind: 'REACTIVATE' });
    expect(back.body.payload).toEqual({ action: 'WITHDRAW_CANCELLATION' });
    const [audited] = await auditsOf(AuditAction.SUBSCRIPTION_CHANGE_REQUESTED, back.body.id);
    expect(audited!.metadata).toMatchObject({
      kind: 'REACTIVATE',
      action: 'WITHDRAW_CANCELLATION',
    });
  });

  it('never withdraws a cancellation asked for after the suspension was lifted', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Contract under review.' });
    const stale = (await ask(c.token, { kind: 'REACTIVATE', note: 'Please lift it.' })).body;
    // The operator lifts the suspension with the own form: that is what the request asked.
    expect((await adminPost(`/subscriptions/${s.id}/reactivate`, {})).status).toBe(200);
    expect(await requestRow(stale.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
    expect(await titlesOf(c.director.id)).toContainEqual({
      title: 'Your facility’s request to reactivate the subscription was closed without a decision',
      link: REQUESTS_LINK,
    });
    // Later the facility asks to leave, and the operator agrees.
    const cancel = (
      await ask(c.token, { kind: 'CANCEL', note: 'We are merging with another facility.' })
    ).body;
    expect((await approve(cancel.id)).status).toBe(200);
    const refused = await approve(stale.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(CLOSED);
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(true);
    expect((await eventsOf(s.id)).map((e) => e.type)).not.toContain('CANCELLATION_WITHDRAWN');
  });

  it('refuses to lift a suspension that is no longer there, and withdraws nothing', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Contract under review.' });
    const asked = (await ask(c.token, { kind: 'REACTIVATE' })).body;
    // Lifted and cancelled since, in a way that left the request waiting.
    await db
      .update(subscriptions)
      .set({ status: 'ACTIVE', suspendedAt: null, suspensionCause: null, cancelAtPeriodEnd: true })
      .where(eq(subscriptions.id, s.id));
    const refused = await approve(asked.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'The suspension was lifted after the request, so there is nothing to reactivate.',
    );
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(true);
    expect((await requestRow(asked.id)).status).toBe('PENDING');
  });

  it('is closed when a payment lifts a suspension for non-payment', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await db
      .update(subscriptions)
      .set({ status: 'SUSPENDED', suspendedAt: new Date(), suspensionCause: 'NON_PAYMENT' })
      .where(eq(subscriptions.id, s.id));
    const asked = (await ask(c.token, { kind: 'REACTIVATE', note: 'We paid today.' })).body;
    expect(asked.payload).toEqual({ action: 'LIFT_SUSPENSION' });
    const [invoice] = await db.select().from(invoices).where(eq(invoices.subscriptionId, s.id));
    const paid = await adminPost(`/invoices/${invoice!.id}/payments`, {
      method: 'BANK_TRANSFER',
      reference: 'TRANSFER-1',
    });
    expect(paid.status).toBe(200);
    expect((await subOf(c.facility.id)).status).toBe('ACTIVE');
    expect(await requestRow(asked.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
  });

  it('applies exactly what was asked: lifting a suspension does not withdraw a cancellation', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    const asked = (await ask(c.token, { kind: 'REACTIVATE', note: 'We want to stay after all.' }))
      .body;
    await adminPost(`/subscriptions/${s.id}/suspend`, { reason: 'Contract under review.' });
    const refused = await approve(asked.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'The subscription was suspended after the request. Reactivate it first, then approve the request – or decline it.',
    );
    expect(await subOf(c.facility.id)).toMatchObject({
      status: 'SUSPENDED',
      cancelAtPeriodEnd: true,
    });
    expect((await requestRow(asked.id)).status).toBe('PENDING');
    // Lifting the suspension by hand is not what was asked: the request stays.
    expect((await adminPost(`/subscriptions/${s.id}/reactivate`, {})).status).toBe(200);
    expect((await requestRow(asked.id)).status).toBe('PENDING');
    const done = await approve(asked.id, { note: 'Agreed by phone.' });
    expect(done.status).toBe(200);
    expect(await subOf(c.facility.id)).toMatchObject({
      status: 'ACTIVE',
      cancelAtPeriodEnd: false,
    });
    // The operator's note goes into the history with the change.
    const withdrawn = (await eventsOf(s.id)).filter((e) => e.type === 'CANCELLATION_WITHDRAWN');
    expect(withdrawn.map((e) => e.note)).toEqual(['Agreed by phone.']);
  });

  it('is closed when the operator withdraws the cancellation by hand', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    const asked = (await ask(c.token, { kind: 'REACTIVATE' })).body;
    expect((await adminPost(`/subscriptions/${s.id}/withdraw-cancellation`)).status).toBe(200);
    expect(await requestRow(asked.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
  });

  it('refuses a request that does not say what to reactivate, so the director asks again', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    const old = await oldRequest(c, 'REACTIVATE');
    const refused = await approve(old.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'This request does not say whether it is to lift the suspension or to withdraw the cancellation. Decline it; the director can ask again.',
    );
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(true);
    expect((await requestRow(old.id)).status).toBe('PENDING');
  });
});

describe('a request belongs to the contract it was asked for', () => {
  it('is closed when the subscription ends, so a new contract starts without it', async () => {
    const c = await customer({ trial: true });
    const s = await subOf(c.facility.id);
    const seats = (await ask(c.token, { kind: 'SEATS', seats: 55 })).body;
    const plan = (await ask(c.token, { kind: 'PLAN', planId: hospital.id })).body;
    const ended = await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: false,
      reason: 'Ended by agreement.',
    });
    expect(ended.status).toBe(200);
    for (const id of [seats.id, plan.id]) {
      expect(await requestRow(id)).toMatchObject(closedAs('ENDED'));
    }
    expect(await titlesOf(c.director.id)).toEqual(
      expect.arrayContaining([
        {
          title: 'Your facility’s request for more staff accounts was closed without a decision',
          link: REQUESTS_LINK,
        },
        {
          title: 'Your facility’s request to change the plan was closed without a decision',
          link: REQUESTS_LINK,
        },
      ]),
    );
    // Started again on the same subscription row: the director asks afresh.
    const restarted = await adminPost(`/organizations/${c.facility.id}/subscription`, {
      planId: clinic.id,
      trial: true,
    });
    expect(restarted.status).toBe(201);
    expect((await subOf(c.facility.id)).id).toBe(s.id);
    const again = await ask(c.token, { kind: 'SEATS', seats: 45 });
    expect(again.status).toBe(201);
    const refused = await approve(seats.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(CLOSED);
    expect((await approve(again.body.id)).status).toBe(200);
    expect((await subOf(c.facility.id)).seats).toBe(45);
    // The directors and the operator see it closed, with its note.
    const view = (await mine(c.token)).body.items.find((r: { id: string }) => r.id === seats.id);
    expect(view).toMatchObject({
      status: 'CLOSED',
      byOperator: false,
      decidedBy: null,
      decisionNote: CLOSED_NOTES.ENDED,
    });
    const queue = await adminGet(`/change-requests?facilityId=${c.facility.id}&status=CLOSED`);
    expect(queue.status).toBe(200);
    expect(queue.body.items.map((r: { id: string }) => r.id).sort()).toEqual(
      [seats.id, plan.id].sort(),
    );
    expect(queue.body.items[0]).toMatchObject({ status: 'CLOSED', decidedBy: null });
  });

  it('is closed when the subscription ends as scheduled', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    const seats = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
    await db
      .update(subscriptions)
      .set({
        currentPeriodStart: new Date(Date.now() - 31 * 86_400_000),
        currentPeriodEnd: new Date(Date.now() - 60_000),
      })
      .where(eq(subscriptions.id, s.id));
    await runSubscriptionLifecycle(new Date(), { facilityIds: [c.facility.id] });
    expect((await subOf(c.facility.id)).status).toBe('CANCELLED');
    expect(await requestRow(seats.id)).toMatchObject(closedAs('ENDED'));
  });

  it('is decided or closed, never both, when the subscription ends at the same moment', async () => {
    const runs = await Promise.all(
      [1, 2, 3].map(async () => {
        const c = await customer();
        const s = await subOf(c.facility.id);
        const asked = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
        const [approved, ended] = await Promise.all([
          approve(asked.id),
          adminPost(`/subscriptions/${s.id}/cancel`, {
            atPeriodEnd: false,
            reason: 'Ended by agreement.',
          }),
        ]);
        return { approved: approved.status, ended: ended.status, row: await requestRow(asked.id) };
      }),
    );
    for (const run of runs) {
      // The end always goes through; the approval either came first or finds the request closed.
      expect(run.ended).toBe(200);
      expect([200, 409]).toContain(run.approved);
      expect(run.row.status).toBe(run.approved === 200 ? 'APPROVED' : 'CLOSED');
    }
  });

  it('is closed when a new subscription starts on an ended one', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: false,
      reason: 'Ended by agreement.',
    });
    // Left waiting from before requests were closed with the contract.
    const old = await oldRequest(c, 'SEATS', { seats: 55 });
    const [open] = await db.select().from(invoices).where(eq(invoices.subscriptionId, s.id));
    await adminPost(`/invoices/${open!.id}/payments`, { method: 'BANK_TRANSFER' });
    const restarted = await adminPost(`/organizations/${c.facility.id}/subscription`, {
      planId: clinic.id,
      trial: true,
    });
    expect(restarted.status).toBe(201);
    expect(await requestRow(old.id)).toMatchObject(closedAs('RESTARTED'));
  });
});

describe('a change made by hand', () => {
  it('closes the director’s waiting request of the same kind, and only that', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    const change = (body: Record<string, unknown>) =>
      adminPost(`/subscriptions/${s.id}/change`, body);
    const seats = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
    const plan = (await ask(c.token, { kind: 'PLAN', planId: hospital.id })).body;
    const cycle = (await ask(c.token, { kind: 'CYCLE', cycle: 'YEARLY' })).body;
    const cancel = (
      await ask(c.token, { kind: 'CANCEL', note: 'We are merging with another facility.' })
    ).body;
    // A price agreed by hand is none of them.
    expect((await change({ priceCents: 12_000 })).status).toBe(200);
    for (const r of [seats, plan, cycle, cancel]) {
      expect((await requestRow(r.id)).status).toBe('PENDING');
    }
    expect((await change({ seats: 45 })).status).toBe(200);
    expect(await requestRow(seats.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
    expect((await requestRow(plan.id)).status).toBe('PENDING');
    // The closed request can no longer undo the operator's own change.
    expect((await approve(seats.id)).status).toBe(409);
    expect((await subOf(c.facility.id)).seats).toBe(45);
    await change({ billingCycle: 'YEARLY' });
    expect(await requestRow(cycle.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
    await change({ planId: hospital.id });
    expect(await requestRow(plan.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
    await adminPost(`/subscriptions/${s.id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Merging, as agreed by phone.',
    });
    expect(await requestRow(cancel.id)).toMatchObject(closedAs('DONE_BY_OPERATOR'));
  });
});

describe('what an approval applies', () => {
  it('never writes the director’s or the operator’s note into the audit', async () => {
    for (const decisionNote of [null, 'Operator note: confirmed by phone with the director.']) {
      const c = await customer();
      const s = await subOf(c.facility.id);
      const note = `Director free text ${randomUUID().slice(0, 8)}: we are merging with Klinika X.`;
      const asked = (await ask(c.token, { kind: 'CANCEL', note })).body;
      expect((await approve(asked.id, decisionNote ? { note: decisionNote } : {})).status).toBe(
        200,
      );
      const rows = await db.select().from(auditLogs).where(eq(auditLogs.resourceId, s.id));
      const text = JSON.stringify(rows.map((r) => r.metadata));
      expect(text).not.toContain(note);
      if (decisionNote) expect(text).not.toContain(decisionNote);
      const changed = rows.find(
        (r) =>
          r.action === AuditAction.SUBSCRIPTION_CHANGED &&
          (r.metadata as { event?: string }).event === 'CANCELLATION_SCHEDULED',
      );
      expect(changed!.metadata).toMatchObject({ reasonGiven: true, fromRequest: asked.id });
      // The history keeps the reason: the operator's note, else the director's.
      const scheduled = (await eventsOf(s.id)).find((e) => e.type === 'CANCELLATION_SCHEDULED');
      expect(scheduled!.note).toBe(decisionNote ?? note);
    }
  });

  it('gives a new plan its own seat limit and price, whatever seats were bought before', async () => {
    const c = await customer();
    const seats = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
    expect((await approve(seats.id)).status).toBe(200);
    const plan = (await ask(c.token, { kind: 'PLAN', planId: hospital.id })).body;
    const [queued] = (await adminGet(`/change-requests?facilityId=${c.facility.id}`)).body.items;
    expect(queued).toMatchObject({ id: plan.id, planName: hospital.name, planSeatLimit: null });
    expect((await approve(plan.id, { note: 'Moving to the hospital plan.' })).status).toBe(200);
    const s = await subOf(c.facility.id);
    expect(s).toMatchObject({
      planId: hospital.id,
      seats: null,
      planSeatLimit: null,
      priceCents: 99_000,
    });
    const own = await api().get('/api/v1/subscription').set(bearer(c.token));
    expect(own.body.seatLimit).toBeNull();
    const planChanged = (await eventsOf(s.id)).find((e) => e.type === 'PLAN_CHANGED');
    expect(planChanged!.note).toBe('Moving to the hospital plan.');

    // Seats bought beyond the old plan's limit give way to the new plan's limit too.
    const d = await customer({ seats: 45 });
    const sixty = (
      await adminPost('/plans', {
        code: code('Sixty'),
        name: `Sixty ${randomUUID().slice(0, 4)}`,
        monthlyPriceCents: 19_900,
        yearlyPriceCents: 199_000,
        seatLimit: 60,
      })
    ).body;
    const toSixty = (await ask(d.token, { kind: 'PLAN', planId: sixty.id })).body;
    const [listed] = (await adminGet(`/change-requests?facilityId=${d.facility.id}`)).body.items;
    expect(listed).toMatchObject({ id: toSixty.id, planSeatLimit: 60 });
    expect((await approve(toSixty.id)).status).toBe(200);
    expect(await subOf(d.facility.id)).toMatchObject({
      seats: null,
      planSeatLimit: 60,
      priceCents: 19_900,
    });
  });
});

describe('an agreed end of the service', () => {
  it('is kept: no reactivation or other change on request, and no withdrawal by hand', async () => {
    const c = await customer();
    const s = await subOf(c.facility.id);
    const seats = (await ask(c.token, { kind: 'SEATS', seats: 50 })).body;
    const requested = await api()
      .post('/api/v1/offboarding')
      .set(bearer(c.token))
      .send({ reason: 'We merge with the regional hospital.' });
    expect(requested.status).toBe(201);
    const scheduled = await adminPost(`/offboardings/${requested.body.id}/schedule`, {
      agreedEndAt: localDate(lastDayOf(s.currentPeriodEnd)),
      note: 'Agreed in the contract, clause 12.',
    });
    expect(scheduled.status).toBe(200);
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(true);
    expect(await requestRow(seats.id)).toMatchObject(closedAs('OFFBOARDING'));
    for (const body of [
      { kind: 'REACTIVATE' },
      { kind: 'SEATS', seats: 60 },
      { kind: 'PLAN', planId: hospital.id },
      { kind: 'CYCLE', cycle: 'YEARLY' },
    ]) {
      const res = await ask(c.token, body);
      expect(res.status, JSON.stringify(body)).toBe(409);
      expect(res.body.error.message).toBe(END_AGREED);
    }
    const refused = await adminPost(`/subscriptions/${s.id}/withdraw-cancellation`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'The end of the service is agreed for this facility. If it stays, withdraw the end of the service first.',
    );
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(true);
    // The facility stays after all: the operator withdraws the end, then the cancellation.
    const stays = await adminPost(`/offboardings/${requested.body.id}/withdraw`, {
      note: 'The facility renewed its contract.',
    });
    expect(stays.status).toBe(200);
    expect((await adminPost(`/subscriptions/${s.id}/withdraw-cancellation`)).status).toBe(200);
    expect((await subOf(c.facility.id)).cancelAtPeriodEnd).toBe(false);
  });

  it('is asked for: reactivating waits until the facility withdraws its own request to end', async () => {
    const c = await customer();
    await adminPost(`/subscriptions/${(await subOf(c.facility.id)).id}/cancel`, {
      atPeriodEnd: true,
      reason: 'Leaving at the end of the period.',
    });
    const requested = await api()
      .post('/api/v1/offboarding')
      .set(bearer(c.token))
      .send({ reason: 'We merge with the regional hospital.' });
    expect(requested.status).toBe(201);
    const res = await ask(c.token, { kind: 'REACTIVATE' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'Your facility has asked to end the service. Withdraw that request first to reactivate the subscription.',
    );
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
