import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { oneTimeTokens, platformSettings, subscriptions, users } from '../src/db/schema.js';
import { accountFactsQuery, STAFF_TARGET } from '../src/modules/subscriptions/readiness.js';
import {
  api,
  bearer,
  createFacility,
  createPatient,
  createUser,
  login,
  PASSWORD,
} from './helpers.js';

/**
 * A new customer's readiness: computed from accounts and the contract only (never clinical data),
 * the same steps for the operator and, as "Getting started", for the facility's directors. Every
 * facility here is this file's own; agreements published by other files are taken as they are.
 */

const DAY = 86_400_000;
const ALL_STEPS = [
  'DIRECTOR_INVITED',
  'DIRECTOR_ACTIVATED',
  'DIRECTOR_TWO_STEP',
  'BILLING_DETAILS',
  'AGREEMENTS',
  'STAFF_ACTIVATED',
  'STAFF_SIGN_IN',
];

interface Step {
  key: string;
  done: boolean;
  date: string | null;
  count?: number;
  target?: number;
  invited?: number;
  days?: number;
  missing?: string[];
}
interface Readiness {
  facilityId: string;
  customer: boolean;
  percent: number;
  complete: boolean;
  steps: Step[];
}

let admin: string;
let planId: string;
/** The customer of "step by step", once every step is done. */
let readyFacilityId: string;

const adminGet = (path: string) => api().get(`/api/v1/admin${path}`).set(bearer(admin));
const adminSend = (method: 'post' | 'put', path: string, body: Record<string, unknown>) =>
  api()[method](`/api/v1/admin${path}`).set(bearer(admin)).send(body);
async function readiness(facilityId: string): Promise<Readiness> {
  const res = await adminGet(`/organizations/${facilityId}/readiness`);
  expect(res.status).toBe(200);
  return res.body;
}
const step = (r: Readiness, key: string) => r.steps.find((s) => s.key === key)!;
const percentOf = (r: Readiness) =>
  Math.floor((r.steps.filter((s) => s.done).length * 100) / r.steps.length);
const near = (iso: string | null, at: number, slackMs = 60_000) => {
  expect(iso).not.toBeNull();
  expect(Math.abs(new Date(iso!).getTime() - at)).toBeLessThan(slackMs);
};

beforeAll(async () => {
  const a = await createUser('ADMIN');
  admin = await login(a.email);
  // Trials and invoices need these; set what this file relies on, whatever others left.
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
  const plan = await adminSend('post', '/plans', {
    code: `READY-${randomUUID().slice(0, 6)}`.toUpperCase(),
    name: 'Readiness plan',
    monthlyPriceCents: 9_900,
    yearlyPriceCents: 99_000,
    seatLimit: null,
  });
  planId = plan.body.id;
});

/** A new customer as the operator creates one: facility, trial, the first director invited. */
async function newCustomer() {
  const res = await adminSend('post', '/organizations', {
    facility: {
      code: `RD-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: `Readiness Clinic ${randomUUID().slice(0, 4)}`,
      type: 'FAMILY_MEDICINE_CENTER',
      region: 'Prishtinë',
      municipality: 'Prishtinë',
    },
    director: {
      email: `ready-director-${randomUUID().slice(0, 8)}@test.local`,
      fullName: 'Drita Director',
    },
    subscription: { planId, trial: true },
  });
  expect(res.status).toBe(201);
  return {
    facilityId: res.body.facility.id as string,
    directorId: res.body.invitedDirector.id as string,
    directorEmail: res.body.invitedDirector.email as string,
    activationToken: new URL(res.body.invitedDirector.activationUrl).searchParams.get('token')!,
  };
}

describe('access', () => {
  it('is the operator’s, and each director’s for their own facility only', async () => {
    const facility = await createFacility();
    const other = await createFacility();
    const director = await login((await createUser('DIRECTOR', facility.id)).email);
    const doctor = await login((await createUser('DOCTOR', facility.id)).email);
    for (const id of [facility.id, other.id]) {
      const res = await api()
        .get(`/api/v1/admin/organizations/${id}/readiness`)
        .set(bearer(director));
      expect(res.status).toBe(403);
    }
    expect(
      (await api().get('/api/v1/admin/readiness/trials-ending').set(bearer(director))).status,
    ).toBe(403);
    expect((await api().get('/api/v1/subscription/readiness').set(bearer(doctor))).status).toBe(
      403,
    );
    expect((await api().get('/api/v1/subscription/readiness').set(bearer(admin))).status).toBe(403);
    expect((await api().get('/api/v1/subscription/readiness')).status).toBe(401);
    // The director's own view is of their own facility, whatever they ask.
    const own = await api()
      .get('/api/v1/subscription/readiness')
      .query({ facilityId: other.id })
      .set(bearer(director));
    expect(own.status).toBe(200);
    expect(own.body.facilityId).toBe(facility.id);
    expect((await adminGet(`/organizations/${randomUUID()}/readiness`)).status).toBe(404);
  });
});

describe('a new customer, step by step', () => {
  let c: Awaited<ReturnType<typeof newCustomer>>;
  let directorToken: string;
  const staff: string[] = [];

  it('starts with the director invited and nothing else done', async () => {
    c = await newCustomer();
    const r = await readiness(c.facilityId);
    expect(r).toMatchObject({ facilityId: c.facilityId, customer: true, complete: false });
    expect(r.steps.map((s) => s.key)).toEqual(ALL_STEPS);
    const [director] = await db.select().from(users).where(eq(users.id, c.directorId));
    expect(step(r, 'DIRECTOR_INVITED')).toMatchObject({ done: true });
    expect(new Date(step(r, 'DIRECTOR_INVITED').date!).getTime()).toBe(
      director!.createdAt.getTime(),
    );
    expect(step(r, 'DIRECTOR_ACTIVATED')).toMatchObject({ done: false, date: null });
    expect(step(r, 'DIRECTOR_TWO_STEP')).toMatchObject({ done: false, date: null });
    expect(step(r, 'BILLING_DETAILS')).toMatchObject({
      done: false,
      date: null,
      missing: ['legalName', 'businessNumber', 'billingAddress'],
    });
    expect(step(r, 'STAFF_ACTIVATED')).toMatchObject({
      done: false,
      count: 0,
      invited: 0,
      target: STAFF_TARGET,
    });
    expect(step(r, 'STAFF_SIGN_IN')).toMatchObject({ done: false, date: null, days: 7 });
    expect(r.percent).toBe(percentOf(r));
    expect(r.percent).toBeLessThan(100);
  });

  it('counts the director once activated, with the date of the activation', async () => {
    const res = await api()
      .post('/api/v1/auth/activate')
      .send({ token: c.activationToken, password: PASSWORD });
    expect(res.status).toBe(204);
    const r = await readiness(c.facilityId);
    expect(step(r, 'DIRECTOR_ACTIVATED').done).toBe(true);
    near(step(r, 'DIRECTOR_ACTIVATED').date, Date.now());
    expect(step(r, 'DIRECTOR_TWO_STEP').done).toBe(false);
    directorToken = await login(c.directorEmail);
  });

  it('counts two-step sign-in of an activated director', async () => {
    const at = new Date(Date.now() - 1000);
    await db.update(users).set({ mfaEnabledAt: at }).where(eq(users.id, c.directorId));
    const r = await readiness(c.facilityId);
    expect(step(r, 'DIRECTOR_TWO_STEP')).toMatchObject({ done: true, date: at.toISOString() });
  });

  it('asks for the billing details an invoice needs', async () => {
    const partial = await adminSend('put', `/organizations/${c.facilityId}/billing-profile`, {
      legalName: 'Readiness Clinic SH.A.',
    });
    expect(partial.status).toBe(200);
    expect(step(await readiness(c.facilityId), 'BILLING_DETAILS')).toMatchObject({
      done: false,
      missing: ['businessNumber', 'billingAddress'],
    });
    const complete = {
      legalName: 'Readiness Clinic SH.A.',
      businessNumber: '811111111',
      billingAddress: 'Rr. Nëna Terezë 1, Prishtinë',
    };
    await adminSend('put', `/organizations/${c.facilityId}/billing-profile`, complete);
    // Done, without a date: the profile keeps only its last change, and a later edit (here an
    // optional contact) must not pass for the day the details were completed.
    expect(step(await readiness(c.facilityId), 'BILLING_DETAILS')).toEqual({
      key: 'BILLING_DETAILS',
      done: true,
      date: null,
      missing: [],
    });
    const edited = await adminSend('put', `/organizations/${c.facilityId}/billing-profile`, {
      ...complete,
      contactName: 'Arta Accountant',
    });
    expect(edited.status).toBe(200);
    expect(step(await readiness(c.facilityId), 'BILLING_DETAILS')).toMatchObject({
      done: true,
      date: null,
    });
  });

  it('follows the agreements still to accept, and counts them once accepted', async () => {
    const agreements = await adminGet(`/organizations/${c.facilityId}/agreements`);
    const pending = agreements.body.agreements
      .filter((a: { pending: boolean }) => a.pending)
      .map((a: { kind: string }) => a.kind);
    expect(step(await readiness(c.facilityId), 'AGREEMENTS')).toMatchObject({
      done: pending.length === 0,
      missing: pending,
    });
    // Whatever other files published: the director accepts what waits.
    const mine = await api().get('/api/v1/subscription/agreements').set(bearer(directorToken));
    for (const a of mine.body.agreements.filter(
      (x: { pending: boolean; document: unknown }) => x.pending && x.document,
    )) {
      const res = await api()
        .post(`/api/v1/subscription/agreements/${a.document.id}/accept`)
        .set(bearer(directorToken))
        .send({ signerName: 'Drita Director', signerTitle: 'Director' });
      expect(res.status).toBe(201);
    }
    expect(step(await readiness(c.facilityId), 'AGREEMENTS')).toMatchObject({
      done: true,
      missing: [],
    });
  });

  it(`needs ${STAFF_TARGET} activated staff besides the directors; invited and disabled ones do not count`, async () => {
    const first = await createUser('DOCTOR', c.facilityId);
    const second = await createUser('NURSE', c.facilityId);
    // Invited, not activated yet; disabled; another director: none of them is staff ready to work.
    await createUser('RECEPTION', c.facilityId, { passwordHash: null });
    await createUser('PHARMACIST', c.facilityId, { isActive: false });
    await createUser('DIRECTOR', c.facilityId);
    staff.push(first.email, second.email);
    expect(step(await readiness(c.facilityId), 'STAFF_ACTIVATED')).toMatchObject({
      done: false,
      count: 2,
      invited: 3,
      date: null,
    });
    const third = await createUser('IT_SUPPORT', c.facilityId);
    staff.push(third.email);
    const ready = step(await readiness(c.facilityId), 'STAFF_ACTIVATED');
    expect(ready).toMatchObject({ done: true, count: 3, invited: 4 });
    expect(new Date(ready.date!).getTime()).toBe(third.createdAt.getTime());
  });

  it('needs a staff sign-in within the last 7 days', async () => {
    // Directors signing in do not count: the step is about the team working in Pacient.
    expect(step(await readiness(c.facilityId), 'STAFF_SIGN_IN').done).toBe(false);
    await login(staff[0]!);
    const recent = step(await readiness(c.facilityId), 'STAFF_SIGN_IN');
    expect(recent.done).toBe(true);
    near(recent.date, Date.now());
    const old = new Date(Date.now() - 10 * DAY);
    await db.update(users).set({ lastLoginAt: old }).where(inArray(users.email, staff));
    expect(step(await readiness(c.facilityId), 'STAFF_SIGN_IN')).toMatchObject({
      done: false,
      date: old.toISOString(),
    });
    await login(staff[1]!);
  });

  it('is complete once every step is done, in the facility list too', async () => {
    const r = await readiness(c.facilityId);
    expect(r.steps.filter((s) => !s.done)).toEqual([]);
    expect(r).toMatchObject({ percent: 100, complete: true });
    readyFacilityId = c.facilityId;
    const list = await adminGet('/organizations');
    const row = list.body.items.find(
      (o: { facility: { id: string } }) => o.facility.id === c.facilityId,
    );
    expect(row.readinessPercent).toBe(100);
    // The directors see the same steps on their dashboard.
    const own = await api().get('/api/v1/subscription/readiness').set(bearer(directorToken));
    expect(own.status).toBe(200);
    expect(own.body).toEqual(r);
  });

  it('reads accounts and the contract, never clinical data', async () => {
    const patient = await createPatient(c.facilityId);
    const body = JSON.stringify(await readiness(c.facilityId));
    expect(body).not.toContain(patient.nationalId);
    expect(body).not.toContain(patient.lastName);
    expect(body).not.toContain(patient.id);
    expect(Object.keys(await readiness(c.facilityId))).toEqual([
      'facilityId',
      'customer',
      'percent',
      'complete',
      'steps',
    ]);
  });
});

describe('dates of the steps', () => {
  it('dates an activation by the link that was used, not by a re-sent invitation', async () => {
    const c = await newCustomer();
    // The first link expired unused, so the operator sends a new one – which marks the old link
    // as used – and the director activates with it two days later.
    const twoDaysAgo = new Date(Date.now() - 2 * DAY);
    await db
      .update(oneTimeTokens)
      .set({ createdAt: new Date(Date.now() - 5 * DAY), expiresAt: twoDaysAgo })
      .where(eq(oneTimeTokens.userId, c.directorId));
    const resent = await adminSend('post', `/users/${c.directorId}/resend-invitation`, {});
    expect(resent.status).toBe(200);
    await db
      .update(oneTimeTokens)
      .set({ usedAt: twoDaysAgo })
      .where(and(eq(oneTimeTokens.userId, c.directorId), isNotNull(oneTimeTokens.usedAt)));
    await db
      .update(oneTimeTokens)
      .set({ createdAt: twoDaysAgo })
      .where(and(eq(oneTimeTokens.userId, c.directorId), sql`${oneTimeTokens.usedAt} IS NULL`));
    const token = new URL(resent.body.activationUrl).searchParams.get('token')!;
    const activated = await api().post('/api/v1/auth/activate').send({ token, password: PASSWORD });
    expect(activated.status).toBe(204);
    const r = await readiness(c.facilityId);
    expect(step(r, 'DIRECTOR_ACTIVATED').done).toBe(true);
    near(step(r, 'DIRECTOR_ACTIVATED').date, Date.now());
  });
});

describe('at national scale', () => {
  /** Every node of an EXPLAIN (FORMAT JSON) plan, with whether it runs once per outer row. */
  type PlanNode = {
    'Node Type': string;
    'Relation Name'?: string;
    'Parent Relationship'?: string;
    Plans?: PlanNode[];
  };
  function nodesOf(node: PlanNode, inSubPlan = false): { node: PlanNode; inSubPlan: boolean }[] {
    const here = inSubPlan || node['Parent Relationship'] === 'SubPlan';
    return [
      { node, inSubPlan: here },
      ...(node.Plans ?? []).flatMap((child) => nodesOf(child, here)),
    ];
  }

  it('reads activation dates through the index, once for all accounts, not a scan per account', async () => {
    const facility = await createFacility();
    await createUser('DIRECTOR', facility.id);
    for (const role of ['DOCTOR', 'NURSE', 'RECEPTION'] as const) {
      await createUser(role, facility.id);
    }
    // Every portal invitation and password reset stays in one_time_tokens: enough tokens of other
    // accounts that only the index on (user_id, purpose) keeps the lookup cheap.
    const tag = randomUUID().slice(0, 8);
    const crowd = await db.execute<{ id: string }>(sql`
      INSERT INTO users (email, full_name, role, locale)
      SELECT 'scale-' || g || '-' || ${tag} || '@test.local', 'Scale ' || g, 'PATIENT', 'en'
        FROM generate_series(1, 2000) g
      RETURNING id`);
    try {
      await db.execute(sql`
        INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at, used_at)
        SELECT u.id, 'ACCOUNT_ACTIVATION', md5(u.id::text || g), now() + interval '3 days', now()
          FROM users u, generate_series(1, 10) g
         WHERE u.email LIKE ${`scale-%-${tag}@test.local`}`);
      await db.execute(sql`ANALYZE one_time_tokens`);
      await db.execute(sql`ANALYZE users`);
      const explained = await db.execute<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
        sql`EXPLAIN (FORMAT JSON) ${accountFactsQuery([facility.id])}`,
      );
      const tokens = nodesOf(explained.rows[0]!['QUERY PLAN'][0]!.Plan).filter(
        (n) => n.node['Relation Name'] === 'one_time_tokens',
      );
      expect(tokens.length).toBeGreaterThan(0);
      expect(tokens.map((n) => n.node['Node Type'])).not.toContain('Seq Scan');
      // A correlated subquery would look the tokens up once per account, inside a SubPlan.
      expect(tokens.filter((n) => n.inSubPlan)).toEqual([]);
    } finally {
      await db.delete(users).where(
        inArray(
          users.id,
          crowd.rows.map((u) => u.id),
        ),
      );
    }
  });
});

describe('a facility that is not a customer', () => {
  it('is not asked for billing details or agreements', async () => {
    const facility = await createFacility();
    await createUser('DIRECTOR', facility.id);
    const r = await readiness(facility.id);
    expect(r.customer).toBe(false);
    expect(r.steps.map((s) => s.key)).toEqual([
      'DIRECTOR_INVITED',
      'DIRECTOR_ACTIVATED',
      'DIRECTOR_TWO_STEP',
      'STAFF_ACTIVATED',
      'STAFF_SIGN_IN',
    ]);
    // The directors' accounts were created with a password: activated, without two-step.
    expect(step(r, 'DIRECTOR_ACTIVATED').done).toBe(true);
    expect(r.percent).toBe(40);
  });

  it('counts no director when the only one is disabled', async () => {
    const facility = await createFacility();
    await createUser('DIRECTOR', facility.id, { isActive: false });
    const r = await readiness(facility.id);
    expect(step(r, 'DIRECTOR_INVITED')).toMatchObject({ done: false, date: null });
    expect(r.percent).toBe(0);
  });
});

describe('trials ending, not ready', () => {
  const endTrialIn = async (facilityId: string, days: number) => {
    const end = new Date(Date.now() + days * DAY);
    const [s] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.facilityId, facilityId));
    await db
      .update(subscriptions)
      .set({
        trialEndsAt: end,
        currentPeriodEnd: end,
        currentPeriodStart: new Date(
          Math.min(s!.currentPeriodStart.getTime(), end.getTime() - DAY),
        ),
      })
      .where(eq(subscriptions.facilityId, facilityId));
  };
  const listed = async () =>
    (await adminGet('/readiness/trials-ending')).body.items as {
      facilityId: string;
      readinessPercent: number;
      open: string[];
      trialEndsAt: string;
    }[];

  it('lists trials ending within 14 days below 100 %, the soonest first', async () => {
    const soon = await newCustomer();
    const sooner = await newCustomer();
    const later = await newCustomer();
    await endTrialIn(soon.facilityId, 10);
    await endTrialIn(sooner.facilityId, 3);
    await endTrialIn(later.facilityId, 20);
    const items = await listed();
    const ids = items.map((i) => i.facilityId);
    expect(ids).toContain(soon.facilityId);
    expect(ids).toContain(sooner.facilityId);
    expect(ids).not.toContain(later.facilityId);
    expect(ids.indexOf(sooner.facilityId)).toBeLessThan(ids.indexOf(soon.facilityId));
    const item = items.find((i) => i.facilityId === soon.facilityId)!;
    const r = await readiness(soon.facilityId);
    expect(item.readinessPercent).toBe(r.percent);
    expect(item.open).toEqual(r.steps.filter((s) => !s.done).map((s) => s.key));
    expect(item.open).toContain('DIRECTOR_ACTIVATED');
  });

  it('leaves out ready customers and subscriptions that are not on trial', async () => {
    await endTrialIn(readyFacilityId, 5);
    const paying = await newCustomer();
    const [s] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.facilityId, paying.facilityId));
    expect((await adminSend('post', `/subscriptions/${s!.id}/activate`, {})).status).toBe(200);
    const ids = (await listed()).map((i) => i.facilityId);
    expect(ids).not.toContain(readyFacilityId);
    expect(ids).not.toContain(paying.facilityId);
  });
});
