import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import {
  facilityOffboardings,
  legalAcceptances,
  legalDocuments,
  operatorRequestMessages,
  operatorRequests,
  organizationAcceptances,
  platformNotices,
  subscriptionChangeRequests,
  subscriptionPlans,
  subscriptions,
} from '../src/db/schema.js';
import { createFacility, createUser } from './helpers.js';

/**
 * The database rules of migration 0030 that no route enforces on its own: a change request is
 * decided once and kept; a notice stays as published; acceptances lose only their network data;
 * a request's messages go only once it is resolved; one open offboarding per facility, closed only
 * with an agreed end date and a director's confirmation.
 */
const DAY = 86_400_000;
let facilityId: string;
let subscriptionId: string;
let adminId: string;
let directorId: string;

/** The text PostgreSQL gave for a refused statement, or null when it went through. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e as { cause?: { message?: string } }).cause?.message ?? String(e),
  );

beforeAll(async () => {
  const f = await createFacility();
  facilityId = f.id;
  adminId = (await createUser('ADMIN')).id;
  directorId = (await createUser('DIRECTOR', f.id)).id;
  const [plan] = await db
    .insert(subscriptionPlans)
    .values({
      code: `T-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: 'Test plan',
      monthlyPriceCents: 10_000,
      yearlyPriceCents: 100_000,
    })
    .returning();
  const [s] = await db
    .insert(subscriptions)
    .values({
      facilityId,
      planId: plan!.id,
      status: 'ACTIVE',
      priceCents: 10_000,
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * DAY),
    })
    .returning();
  subscriptionId = s!.id;
});

describe('subscription change requests', () => {
  const ask = (kind: 'SEATS' | 'CYCLE' | 'PLAN' = 'SEATS') =>
    db
      .insert(subscriptionChangeRequests)
      .values({
        facilityId,
        subscriptionId,
        requestedById: directorId,
        kind,
        payload: kind === 'SEATS' ? { seats: 25 } : { cycle: 'YEARLY' },
        note: 'Two new doctors start next month.',
      })
      .returning()
      .then((rows) => rows[0]!);
  const decide = (id: string, set: Partial<typeof subscriptionChangeRequests.$inferInsert>) =>
    db.update(subscriptionChangeRequests).set(set).where(eq(subscriptionChangeRequests.id, id));

  it('takes one pending request per subscription and kind', async () => {
    const first = await ask('SEATS');
    expect(first.status).toBe('PENDING');
    expect(await refusal(ask('SEATS'))).toMatch(/subscription_change_requests_pending_uq/);
    // Another kind may wait at the same time; a decided one makes room for a new one.
    const cycle = await ask('CYCLE');
    await decide(first.id, { status: 'WITHDRAWN', decidedById: directorId, decidedAt: new Date() });
    const again = await ask('SEATS');
    await decide(again.id, { status: 'APPROVED', decidedById: adminId, decidedAt: new Date() });
    await decide(cycle.id, {
      status: 'DECLINED',
      decidedById: adminId,
      decidedAt: new Date(),
      decisionNote: 'Yearly billing starts with the next contract.',
    });
  });

  it('is decided once, with who and when, and then kept as it is', async () => {
    const r = await ask();
    // A pending request is not edited, and a decision says who and when.
    expect(await refusal(decide(r.id, { note: 'Rewritten' }))).toMatch(/decided once/);
    expect(await refusal(decide(r.id, { status: 'APPROVED' }))).toMatch(/decision_ck/);
    expect(
      await refusal(
        decide(r.id, { status: 'DECLINED', decidedById: adminId, decidedAt: new Date() }),
      ),
    ).toMatch(/declined_ck/);
    expect(
      await refusal(
        decide(r.id, {
          status: 'APPROVED',
          decidedById: adminId,
          decidedAt: new Date(),
          payload: { seats: 99 },
        }),
      ),
    ).toMatch(/decided once/);
    await decide(r.id, {
      status: 'APPROVED',
      decidedById: adminId,
      decidedAt: new Date(),
      decisionNote: 'Done.',
    });
    expect(
      await refusal(decide(r.id, { decisionNote: 'Another note', decidedAt: new Date() })),
    ).toMatch(/decided once/);
    expect(
      await refusal(
        decide(r.id, { status: 'PENDING', decidedById: null, decidedAt: null, decisionNote: null }),
      ),
    ).toMatch(/decided once/);
    expect(
      await refusal(
        db.delete(subscriptionChangeRequests).where(eq(subscriptionChangeRequests.id, r.id)),
      ),
    ).toMatch(/cannot be deleted/);
  });
});

describe('platform notices', () => {
  const publish = (values: Partial<typeof platformNotices.$inferInsert> = {}) =>
    db
      .insert(platformNotices)
      .values({
        kind: 'MAINTENANCE',
        tone: 'WARNING',
        textSq: 'Mirëmbajtje e planifikuar të shtunën 22:00–23:00.',
        startsAt: new Date(Date.now() + DAY),
        endsAt: new Date(Date.now() + DAY + 3_600_000),
        createdById: adminId,
        ...values,
      })
      .returning()
      .then((rows) => rows[0]!);
  const change = (id: string, set: Partial<typeof platformNotices.$inferInsert>) =>
    db.update(platformNotices).set(set).where(eq(platformNotices.id, id));

  it('needs the Albanian text and an end after the start', async () => {
    expect(await refusal(publish({ textSq: '  ' }))).toMatch(/platform_notices_text_ck/);
    expect(await refusal(publish({ textEn: '' }))).toMatch(/platform_notices_text_ck/);
    expect(await refusal(publish({ endsAt: new Date(Date.now() + DAY) }))).toMatch(
      /platform_notices_window_ck/,
    );
    expect(await refusal(publish({ tone: 'DANGER' as 'INFO' }))).toMatch(/tone_ck/);
    // Open-ended (an incident whose end is not known yet).
    await publish({ kind: 'INCIDENT', endsAt: null, startsAt: new Date() });
  });

  it('stays as published: only the reminder and the withdrawal are set, once each', async () => {
    const n = await publish();
    expect(await refusal(change(n.id, { textSq: 'Tjetër tekst' }))).toMatch(/cannot be changed/);
    await change(n.id, { reminderSentAt: new Date() });
    expect(await refusal(change(n.id, { reminderSentAt: null }))).toMatch(/cannot be changed/);
    // A withdrawal says who withdrew it.
    expect(await refusal(change(n.id, { withdrawnAt: new Date() }))).toMatch(/withdrawn_ck/);
    await change(n.id, { withdrawnAt: new Date(), withdrawnById: adminId });
    expect(await refusal(change(n.id, { withdrawnAt: null, withdrawnById: null }))).toMatch(
      /cannot be changed/,
    );
    expect(await refusal(db.delete(platformNotices).where(eq(platformNotices.id, n.id)))).toMatch(
      /cannot be deleted/,
    );
  });
});

describe('acceptances', () => {
  it('lose only their IP address and browser, and are never deleted', async () => {
    const user = await createUser('DOCTOR', facilityId);
    const version = `t-${randomUUID().slice(0, 8)}`;
    const [userAcceptance] = await db
      .insert(legalAcceptances)
      .values({
        userId: user.id,
        kind: 'TERMS',
        version,
        locale: 'sq',
        ip: '192.0.2.10',
        userAgent: 'Mozilla/5.0 (test)',
      })
      .returning();
    // A draft only to point at: a published text would stay public for later test files.
    const [doc] = await db
      .insert(legalDocuments)
      .values({
        kind: 'DPA',
        version,
        locale: 'en',
        title: 'Data processing agreement',
        body: 'Test agreement that is long enough.',
      })
      .returning();
    const [orgAcceptance] = await db
      .insert(organizationAcceptances)
      .values({
        facilityId,
        documentId: doc!.id,
        kind: 'DPA',
        version,
        acceptedById: directorId,
        signerName: 'A. Director',
        signerTitle: 'Director',
        ip: '192.0.2.11',
        userAgent: 'Mozilla/5.0 (test)',
      })
      .returning();

    for (const [table, id] of [
      [legalAcceptances, userAcceptance!.id],
      [organizationAcceptances, orgAcceptance!.id],
    ] as const) {
      const where = eq(table.id, id);
      // Anything but removing both network fields is refused – one of them alone too.
      expect(await refusal(db.update(table).set({ version: '9.9' }).where(where))).toMatch(
        /kept as recorded/,
      );
      expect(await refusal(db.update(table).set({ ip: null }).where(where))).toMatch(
        /kept as recorded/,
      );
      expect(
        await refusal(
          db.update(table).set({ ip: null, userAgent: null, acceptedAt: new Date() }).where(where),
        ),
      ).toMatch(/kept as recorded/);
      await db.update(table).set({ ip: null, userAgent: null }).where(where);
      const [row] = await db.select().from(table).where(where);
      expect(row).toMatchObject({ ip: null, userAgent: null, version });
      expect(await refusal(db.update(table).set({ ip: '192.0.2.12' }).where(where))).toMatch(
        /kept as recorded/,
      );
      expect(await refusal(db.delete(table).where(where))).toMatch(/cannot be deleted/);
    }
  });
});

describe('requests to the operator', () => {
  it('lose their messages and subject only once resolved, and messages are never edited', async () => {
    const [request] = await db
      .insert(operatorRequests)
      .values({
        reference: `REQ-T-${randomUUID().slice(0, 8)}`,
        facilityId,
        requesterId: directorId,
        category: 'BILLING',
        subject: 'Invoice address',
      })
      .returning();
    const where = eq(operatorRequests.id, request!.id);
    await db
      .insert(operatorRequestMessages)
      .values({ requestId: request!.id, authorId: directorId, body: 'Please change it.' });
    const messages = eq(operatorRequestMessages.requestId, request!.id);

    expect(await refusal(db.delete(operatorRequestMessages).where(messages))).toMatch(
      /kept as written/,
    );
    expect(await refusal(db.update(operatorRequests).set({ subject: ' ' }).where(where))).toMatch(
      /operator_requests_subject_ck/,
    );

    await db
      .update(operatorRequests)
      .set({ status: 'RESOLVED', resolvedAt: new Date() })
      .where(where);
    expect(
      await refusal(db.update(operatorRequestMessages).set({ body: 'Edited' }).where(messages)),
    ).toMatch(/kept as written/);
    // What the retention job does once a resolved request is old enough.
    await db.delete(operatorRequestMessages).where(messages);
    await db.update(operatorRequests).set({ subject: '' }).where(where);
    expect(await db.select().from(operatorRequestMessages).where(messages)).toEqual([]);
    // Without its text it cannot be opened again.
    expect(
      await refusal(
        db.update(operatorRequests).set({ status: 'OPEN', resolvedAt: null }).where(where),
      ),
    ).toMatch(/operator_requests_subject_ck/);
  });
});

describe('facility offboardings', () => {
  const request = (
    facility: string,
    values: Partial<typeof facilityOffboardings.$inferInsert> = {},
  ) =>
    db
      .insert(facilityOffboardings)
      .values({
        facilityId: facility,
        requestedById: directorId,
        reason: 'The clinic merges with the regional hospital.',
        wishedEndAt: '2027-03-31',
        ...values,
      })
      .returning()
      .then((rows) => rows[0]!);
  const set = (id: string, values: Partial<typeof facilityOffboardings.$inferInsert>) =>
    db.update(facilityOffboardings).set(values).where(eq(facilityOffboardings.id, id));

  it('keeps one open offboarding per facility', async () => {
    const f = await createFacility();
    const first = await request(f.id);
    expect(first).toMatchObject({ status: 'REQUESTED', exportStatus: 'NONE' });
    expect(await refusal(request(f.id))).toMatch(/facility_offboardings_open_uq/);
    await set(first.id, { status: 'WITHDRAWN' });
    await request(f.id);
  });

  it('is scheduled with an agreed end date and closed only after a director confirmed', async () => {
    const f = await createFacility();
    const o = await request(f.id);
    expect(await refusal(set(o.id, { status: 'SCHEDULED' }))).toMatch(/status_ck/);
    await set(o.id, { status: 'SCHEDULED', agreedEndAt: '2027-03-31' });
    const close = { status: 'CLOSED' as const, closedAt: new Date(), closedById: adminId };
    expect(await refusal(set(o.id, close))).toMatch(/status_ck/);
    expect(await refusal(set(o.id, { directorConfirmedAt: new Date() }))).toMatch(/confirmed_ck/);
    await set(o.id, { directorConfirmedAt: new Date(), directorConfirmedById: directorId });
    expect(await refusal(set(o.id, { status: 'CLOSED' }))).toMatch(/status_ck/);
    await set(o.id, close);
  });

  it('takes only an age public key and well-formed hashes', async () => {
    const f = await createFacility();
    const o = await request(f.id);
    expect(await refusal(set(o.id, { exportRecipient: 'ssh-ed25519 AAAA' }))).toMatch(
      /recipient_ck/,
    );
    expect(await refusal(set(o.id, { exportStatus: 'DONE' as 'READY' }))).toMatch(/export_ck/);
    expect(await refusal(set(o.id, { exportSha256: 'not-a-hash' }))).toMatch(/export_ck/);
    await set(o.id, {
      exportRecipient: `age1${'q'.repeat(58)}`,
      exportStatus: 'READY',
      exportSha256: 'a'.repeat(64),
      exportSizeBytes: 1234,
      downloadTokenHash: 'b'.repeat(64),
    });
  });
});
