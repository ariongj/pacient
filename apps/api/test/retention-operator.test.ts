import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import {
  auditLogs,
  legalAcceptances,
  legalDocuments,
  operatorRequestMessages,
  operatorRequests,
  organizationAcceptances,
  retentionPolicies,
} from '../src/db/schema.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import { runRetentionOnce } from '../src/modules/privacy/retention.js';
import { api, bearer, createUser, createWorld, login } from './helpers.js';

/**
 * Retention of the operator's own records (round 3, C2): the IP address and browser recorded with
 * old acceptances (ACCEPTANCE_NETWORK) and the text of requests to the operator resolved long ago
 * (OPERATOR_REQUESTS). The proof – who accepted what, when; which request, when – stays.
 *
 * The retention job works on the whole shared database; the assertions look at this file's own
 * rows, and the Ministry's policy changes are put back afterwards.
 */

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const tag = `R${randomUUID().slice(0, 6)}`;

let w: Awaited<ReturnType<typeof createWorld>>;
let admin: { id: string; token: string };
let director: { id: string; token: string };

const runAsMinistry = () =>
  api().post('/api/v1/privacy/retention/run').set(bearer(w.tokens.ministry));
const countOf = (body: { categories: { category: string; count: number }[] }, c: string) =>
  body.categories.find((x) => x.category === c)?.count;

beforeAll(async () => {
  w = await createWorld();
  const a = await createUser('ADMIN');
  admin = { id: a.id, token: await login(a.email) };
  const d = await createUser('DIRECTOR', w.facility.id);
  director = { id: d.id, token: await login(d.email) };
});

afterAll(async () => {
  // The defaults again, whatever a test changed.
  await db
    .update(retentionPolicies)
    .set({ isActive: true, retainDays: 365 })
    .where(eq(retentionPolicies.category, 'ACCEPTANCE_NETWORK'));
});

describe('the policies', () => {
  it('lists both categories with their defaults, and the Ministry alone changes them', async () => {
    const res = await api().get('/api/v1/privacy/retention').set(bearer(w.tokens.ministry));
    expect(res.status).toBe(200);
    const byCategory = new Map(
      (res.body.items as { category: string }[]).map((p) => [p.category, p]),
    );
    expect(byCategory.get('ACCEPTANCE_NETWORK')).toMatchObject({
      action: 'ANONYMISE',
      defaultDays: 365,
      description: expect.stringContaining('IP address and browser'),
    });
    expect(byCategory.get('OPERATOR_REQUESTS')).toMatchObject({
      action: 'ANONYMISE',
      defaultDays: 1095,
      description: expect.stringContaining('requests to the operator'),
    });
    expect(
      (
        await api()
          .patch('/api/v1/privacy/retention/OPERATOR_REQUESTS')
          .set(bearer(w.tokens.director))
          .send({ retainDays: 30 })
      ).status,
    ).toBe(403);
  });
});

describe('ACCEPTANCE_NETWORK', () => {
  let oldUser: string;
  let recentUser: string;
  let oldOrg: string;
  let recentOrg: string;

  beforeAll(async () => {
    const people = await Promise.all([createUser('NURSE', w.facility.id), createUser('PATIENT')]);
    const [old, recent] = await db
      .insert(legalAcceptances)
      .values([
        {
          userId: people[0].id,
          kind: 'TERMS',
          version: tag,
          locale: 'sq',
          ip: '203.0.113.7',
          userAgent: 'Mozilla/5.0 (test)',
          acceptedAt: ago(400),
        },
        {
          userId: people[1].id,
          kind: 'TERMS',
          version: tag,
          locale: 'en',
          ip: '203.0.113.8',
          userAgent: 'Mozilla/5.0 (test)',
          acceptedAt: ago(100),
        },
      ])
      .returning();
    oldUser = old!.id;
    recentUser = recent!.id;
    // A draft agreement to accept against (never published: no other file sees it as current).
    const [doc] = await db
      .insert(legalDocuments)
      .values({
        kind: 'DPA',
        version: tag,
        locale: 'sq',
        title: 'DPA test',
        body: 'A text that is long enough to be a legal document body for the test.',
      })
      .returning();
    const [oldA, recentA] = await db
      .insert(organizationAcceptances)
      .values([
        {
          facilityId: w.facility.id,
          documentId: doc!.id,
          kind: 'DPA',
          version: tag,
          acceptedById: director.id,
          signerName: 'Drejtori Test',
          signerTitle: 'Drejtor',
          ip: '198.51.100.1',
          userAgent: null,
          acceptedAt: ago(500),
        },
        {
          facilityId: w.otherFacility.id,
          documentId: doc!.id,
          kind: 'DPA',
          version: tag,
          acceptedById: w.users.otherDirector.id,
          signerName: 'Drejtori Tjetër',
          signerTitle: 'Drejtor',
          ip: '198.51.100.2',
          userAgent: 'Mozilla/5.0 (test)',
          acceptedAt: ago(10),
        },
      ])
      .returning();
    oldOrg = oldA!.id;
    recentOrg = recentA!.id;
  });

  it('previews, then removes only the network data of acceptances older than a year', async () => {
    const preview = await api()
      .post('/api/v1/privacy/retention/preview')
      .set(bearer(w.tokens.director));
    expect(countOf(preview.body, 'ACCEPTANCE_NETWORK')).toBeGreaterThanOrEqual(2);
    // A preview changes nothing.
    const [still] = await db
      .select()
      .from(legalAcceptances)
      .where(eq(legalAcceptances.id, oldUser));
    expect(still!.ip).toBe('203.0.113.7');

    const run = await runAsMinistry();
    expect(run.status).toBe(200);
    expect(countOf(run.body, 'ACCEPTANCE_NETWORK')).toBeGreaterThanOrEqual(2);

    const users = await db
      .select()
      .from(legalAcceptances)
      .where(inArray(legalAcceptances.id, [oldUser, recentUser]));
    const byId = new Map(users.map((r) => [r.id, r]));
    // The proof stays as recorded: who, which version, in which language, when.
    expect(byId.get(oldUser)).toMatchObject({
      ip: null,
      userAgent: null,
      kind: 'TERMS',
      version: tag,
      locale: 'sq',
    });
    expect(Date.now() - byId.get(oldUser)!.acceptedAt.getTime()).toBeGreaterThan(399 * DAY);
    expect(byId.get(recentUser)).toMatchObject({
      ip: '203.0.113.8',
      userAgent: 'Mozilla/5.0 (test)',
    });

    const orgs = await db
      .select()
      .from(organizationAcceptances)
      .where(inArray(organizationAcceptances.id, [oldOrg, recentOrg]));
    const org = new Map(orgs.map((r) => [r.id, r]));
    expect(org.get(oldOrg)).toMatchObject({
      ip: null,
      userAgent: null,
      signerName: 'Drejtori Test',
      acceptedById: director.id,
    });
    expect(org.get(recentOrg)).toMatchObject({ ip: '198.51.100.2' });
  });

  it('audits it with counts only, in the administrative audit, and once', async () => {
    const entries = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AuditAction.PRIVACY_ACCEPTANCE_NETWORK_MINIMISED))
      .orderBy(sql`${auditLogs.occurredAt} DESC`)
      .limit(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      actorRole: 'MINISTRY',
      resourceType: 'retention',
      resourceId: null,
      patientId: null,
      metadata: {
        retainDays: 365,
        counts: {
          legal_acceptances: expect.any(Number),
          organization_acceptances: expect.any(Number),
        },
      },
    });
    const counts = (entry!.metadata as { counts: Record<string, number> }).counts;
    expect(counts.legal_acceptances).toBeGreaterThanOrEqual(1);
    expect(counts.organization_acceptances).toBeGreaterThanOrEqual(1);
    // Nothing but the counts and the period: no ids, addresses or names.
    expect(JSON.stringify(entry!.metadata)).not.toMatch(/203\.0|198\.51|Drejtor|[0-9a-f]{8}-/);

    // The nightly job (no actor) is listed in the administrative audit: the operator's own
    // records. A run the Ministry starts is the Ministry's action and stays out of it.
    const auditIds = async () =>
      (
        await api()
          .get('/api/v1/admin/audit')
          .query({ category: 'platform', pageSize: 100 })
          .set(bearer(admin.token))
      ).body.items.map((i: { id: string }) => i.id);
    expect(await auditIds()).not.toContain(entry!.id);
    const someone = await createUser('PHARMACIST', w.facility.id);
    await db.insert(legalAcceptances).values({
      userId: someone.id,
      kind: 'PRIVACY',
      version: tag,
      locale: 'sr',
      ip: '203.0.113.9',
      acceptedAt: ago(366),
    });
    const nightly = await runRetentionOnce(new Date());
    expect(nightly.categories.find((c) => c.category === 'ACCEPTANCE_NETWORK')!.count).toBe(1);
    const [byJob] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AuditAction.PRIVACY_ACCEPTANCE_NETWORK_MINIMISED))
      .orderBy(sql`${auditLogs.occurredAt} DESC`)
      .limit(1);
    expect(byJob).toMatchObject({
      actorUserId: null,
      metadata: { counts: { legal_acceptances: 1, organization_acceptances: 0 } },
    });
    expect(await auditIds()).toContain(byJob!.id);

    // Run again: nothing is left to remove, so nothing more is audited.
    const since = new Date();
    const again = await runRetentionOnce(new Date());
    expect(again.categories.find((c) => c.category === 'ACCEPTANCE_NETWORK')!.count).toBe(0);
    const later = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.PRIVACY_ACCEPTANCE_NETWORK_MINIMISED),
          gt(auditLogs.occurredAt, since),
        ),
      );
    expect(later).toHaveLength(0);
  });

  it('follows the period the Ministry sets, and stops when switched off', async () => {
    expect(
      (
        await api()
          .patch('/api/v1/privacy/retention/ACCEPTANCE_NETWORK')
          .set(bearer(w.tokens.ministry))
          .send({ isActive: false })
      ).status,
    ).toBe(200);
    await db
      .update(retentionPolicies)
      .set({ retainDays: 5 })
      .where(eq(retentionPolicies.category, 'ACCEPTANCE_NETWORK'));
    const off = await runRetentionOnce(new Date());
    expect(off.categories.some((c) => c.category === 'ACCEPTANCE_NETWORK')).toBe(false);
    const [kept] = await db
      .select()
      .from(organizationAcceptances)
      .where(eq(organizationAcceptances.id, recentOrg));
    expect(kept!.ip).toBe('198.51.100.2');

    await db
      .update(retentionPolicies)
      .set({ isActive: true })
      .where(eq(retentionPolicies.category, 'ACCEPTANCE_NETWORK'));
    await runRetentionOnce(new Date());
    const [gone] = await db
      .select()
      .from(organizationAcceptances)
      .where(eq(organizationAcceptances.id, recentOrg));
    expect(gone).toMatchObject({ ip: null, userAgent: null, signerName: 'Drejtori Tjetër' });
  });

  it('can still never delete an acceptance or change anything else', async () => {
    await expect(
      db.delete(legalAcceptances).where(eq(legalAcceptances.id, oldUser)),
    ).rejects.toThrow();
    await expect(
      db
        .update(organizationAcceptances)
        .set({ ip: null, userAgent: null, signerName: 'Someone else' })
        .where(eq(organizationAcceptances.id, oldOrg)),
    ).rejects.toThrow();
  });
});

describe('OPERATOR_REQUESTS', () => {
  const create = (subject: string) =>
    api()
      .post('/api/v1/operator-requests')
      .set(bearer(director.token))
      .send({ category: 'BILLING', subject, body: `${subject}: the details of the question.` });
  const answerAndResolve = (id: string) =>
    api()
      .post(`/api/v1/admin/requests/${id}/messages`)
      .set(bearer(admin.token))
      .send({ body: 'Corrected on the next invoice.', status: 'RESOLVED' });
  const messagesOf = (id: string) =>
    db.select().from(operatorRequestMessages).where(eq(operatorRequestMessages.requestId, id));

  let oldId: string;
  let recentId: string;
  let openId: string;

  beforeAll(async () => {
    const old = await create(`${tag} Invoice of 2023`);
    const recent = await create(`${tag} Invoice of last month`);
    const open = await create(`${tag} Still open`);
    for (const r of [old, recent, open]) expect(r.status).toBe(201);
    oldId = old.body.id;
    recentId = recent.body.id;
    openId = open.body.id;
    for (const id of [oldId, recentId]) expect((await answerAndResolve(id)).status).toBe(201);
    // Resolved three years and a few days ago, and a hundred days ago.
    await db
      .update(operatorRequests)
      .set({ resolvedAt: ago(1100) })
      .where(eq(operatorRequests.id, oldId));
    await db
      .update(operatorRequests)
      .set({ resolvedAt: ago(100) })
      .where(eq(operatorRequests.id, recentId));
    await db
      .update(operatorRequests)
      .set({ createdAt: ago(2000) })
      .where(eq(operatorRequests.id, openId));
  });

  it('removes the messages and the subject of requests resolved more than three years ago', async () => {
    const preview = await runRetentionOnce(new Date(), { dryRun: true });
    expect(
      preview.categories.find((c) => c.category === 'OPERATOR_REQUESTS')!.count,
    ).toBeGreaterThanOrEqual(1);
    expect(await messagesOf(oldId)).toHaveLength(2);

    const run = await runAsMinistry();
    expect(run.status).toBe(200);
    expect(countOf(run.body, 'OPERATOR_REQUESTS')).toBeGreaterThanOrEqual(1);

    const [old] = await db.select().from(operatorRequests).where(eq(operatorRequests.id, oldId));
    // The reference, category, facility, status and dates stay: the request happened.
    expect(old).toMatchObject({
      subject: '',
      status: 'RESOLVED',
      category: 'BILLING',
      facilityId: w.facility.id,
      reference: expect.stringMatching(/^REQ-/),
    });
    expect(old!.resolvedAt).not.toBeNull();
    expect(await messagesOf(oldId)).toHaveLength(0);

    // Resolved recently, or not resolved at all however old: untouched.
    for (const id of [recentId, openId]) {
      const [r] = await db.select().from(operatorRequests).where(eq(operatorRequests.id, id));
      expect(r!.subject).toMatch(new RegExp(`^${tag}`));
    }
    expect(await messagesOf(recentId)).toHaveLength(2);
    expect(await messagesOf(openId)).toHaveLength(1);

    // The audit of the request keeps ids and statuses only, as always: nothing to remove there.
    const audits = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceType, 'operator_request'), eq(auditLogs.resourceId, oldId)));
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits.map((a) => a.metadata))).not.toContain(tag);

    // A second run finds nothing more of it.
    const again = await runRetentionOnce(new Date(), { dryRun: true });
    expect(again.categories.find((c) => c.category === 'OPERATOR_REQUESTS')!.count).toBe(0);
  });

  it('keeps the emptied request in the lists, and it cannot be opened again', async () => {
    const detail = await api()
      .get(`/api/v1/operator-requests/${oldId}`)
      .set(bearer(director.token));
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ subject: '', status: 'RESOLVED', messages: [] });

    // Writing again would reopen a request without a subject: refused, nothing is added.
    const reply = await api()
      .post(`/api/v1/operator-requests/${oldId}/messages`)
      .set(bearer(director.token))
      .send({ body: 'One more question about this.' });
    expect(reply.status).toBe(400);
    expect(await messagesOf(oldId)).toHaveLength(0);
    const [row] = await db.select().from(operatorRequests).where(eq(operatorRequests.id, oldId));
    expect(row!.status).toBe('RESOLVED');
  });

  it('never removes the messages of a request that is not resolved (database guard)', async () => {
    await expect(
      db.delete(operatorRequestMessages).where(eq(operatorRequestMessages.requestId, openId)),
    ).rejects.toThrow();
    await expect(
      db.update(operatorRequests).set({ subject: '' }).where(eq(operatorRequests.id, openId)),
    ).rejects.toThrow();
  });
});
