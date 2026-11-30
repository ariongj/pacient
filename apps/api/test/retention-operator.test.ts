import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, pool } from '../src/db/client.js';
import {
  auditLogs,
  legalAcceptances,
  legalDocuments,
  legalHolds,
  notifications,
  operatorRequestMessages,
  operatorRequests,
  organizationAcceptances,
  retentionPolicies,
} from '../src/db/schema.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import { LEGAL_TEMPLATES } from '../src/modules/platform/legal-templates.js';
import { RETENTION_CATEGORIES, runRetentionOnce } from '../src/modules/privacy/retention.js';
import { api, bearer, createPatient, createUser, createWorld, login } from './helpers.js';

/**
 * Retention of the operator's own records (round 3, C2): the IP address and browser recorded with
 * old acceptances (ACCEPTANCE_NETWORK) and the text of requests to the operator resolved long ago
 * (OPERATOR_REQUESTS). The proof – who accepted what, when; which request, when – stays.
 *
 * The retention job works on the whole shared database; the assertions look at this file's own
 * rows, and the Ministry's policy changes are put back afterwards. Last, the privacy notice's
 * account of what the web app keeps in the browser.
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

/** Makes the database refuse audit rows of one action: the change must be rolled back with it. */
async function withAuditRefused<T>(action: string, fn: () => Promise<T>) {
  await db.execute(
    sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_audit_retention() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = '${action}' THEN RAISE EXCEPTION 'audit refused (test)'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`),
  );
  await db.execute(
    sql.raw(`CREATE TRIGGER test_refuse_audit_retention BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION test_refuse_audit_retention()`),
  );
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw('DROP TRIGGER IF EXISTS test_refuse_audit_retention ON audit_logs'));
    await db.execute(sql.raw('DROP FUNCTION IF EXISTS test_refuse_audit_retention()'));
  }
}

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

describe('legal holds', () => {
  it('are checked by every category whose rows can be linked to a patient', async () => {
    const dialect = new PgDialect();
    const linked = await db.execute<{ table_name: string }>(sql`
      SELECT DISTINCT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name IN ('user_id', 'patient_id')`);
    const withPatientLink = new Set(linked.rows.map((r) => r.table_name));
    const unchecked = RETENTION_CATEGORIES.flatMap((c) =>
      [{ table: c.table, where: c.where }, ...(c.alsoTables ?? [])]
        .filter((t) => withPatientLink.has(t.table))
        .filter((t) => !dialect.sqlToQuery(t.where(new Date())).sql.includes('legal_holds'))
        .map((t) => `${c.category} (${t.table})`),
    );
    expect(unchecked).toEqual([]);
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

  it('skips the acceptances of a patient under a legal hold, like every category', async () => {
    const account = await createUser('PATIENT');
    const patient = await createPatient(w.facility.id, { userId: account.id });
    const before = await runRetentionOnce(new Date(), { dryRun: true });
    await db.insert(legalHolds).values({
      patientId: patient.id,
      reason: 'Court case (test)',
      createdById: w.users.director.id,
    });
    const [held] = await db
      .insert(legalAcceptances)
      .values({
        userId: account.id,
        kind: 'TERMS',
        version: tag,
        locale: 'sq',
        ip: '203.0.113.50',
        userAgent: 'Held/1.0',
        acceptedAt: ago(400),
      })
      .returning();
    // Neither the preview counts it nor the run removes anything of it.
    const preview = await runRetentionOnce(new Date(), { dryRun: true });
    expect(countOf(preview, 'ACCEPTANCE_NETWORK')).toBe(countOf(before, 'ACCEPTANCE_NETWORK'));
    await runRetentionOnce(new Date());
    const kept = async () =>
      (await db.select().from(legalAcceptances).where(eq(legalAcceptances.id, held!.id)))[0]!;
    expect(await kept()).toMatchObject({ ip: '203.0.113.50', userAgent: 'Held/1.0' });

    // Once the hold is released, the next run removes it as any other.
    await db
      .update(legalHolds)
      .set({ releasedAt: new Date(), releasedById: w.users.director.id })
      .where(eq(legalHolds.patientId, patient.id));
    await runRetentionOnce(new Date());
    expect(await kept()).toMatchObject({ ip: null, userAgent: null, version: tag });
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
    expect(countOf(preview, 'OPERATOR_REQUESTS')).toBeGreaterThanOrEqual(1);
    expect(await messagesOf(oldId)).toHaveLength(2);

    const run = await runAsMinistry();
    expect(run.status).toBe(200);
    // The run removes what the preview counted, request by request.
    expect(countOf(run.body, 'OPERATOR_REQUESTS')).toBe(countOf(preview, 'OPERATOR_REQUESTS'));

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

  it('audits the removal with counts only, in its own transaction', async () => {
    const [entry] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AuditAction.PRIVACY_OPERATOR_REQUESTS_MINIMISED))
      .orderBy(sql`${auditLogs.occurredAt} DESC`)
      .limit(1);
    expect(entry).toMatchObject({
      actorRole: 'MINISTRY',
      resourceType: 'retention',
      resourceId: null,
      patientId: null,
      metadata: {
        retainDays: 1095,
        counts: {
          operator_requests: expect.any(Number),
          operator_request_messages: expect.any(Number),
        },
      },
    });
    const counts = (entry!.metadata as { counts: Record<string, number> }).counts;
    expect(counts.operator_requests).toBeGreaterThanOrEqual(1);
    expect(counts.operator_request_messages).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(entry!.metadata)).not.toMatch(new RegExp(`${tag}|REQ-|[0-9a-f]{8}-`));

    // When the audit entry cannot be written, nothing is removed either.
    const res = await create(`${tag} Audited with it`);
    expect((await answerAndResolve(res.body.id)).status).toBe(201);
    await db
      .update(operatorRequests)
      .set({ resolvedAt: ago(1200) })
      .where(eq(operatorRequests.id, res.body.id));
    await withAuditRefused(AuditAction.PRIVACY_OPERATOR_REQUESTS_MINIMISED, async () => {
      await expect(runRetentionOnce(new Date())).rejects.toThrow();
    });
    const [kept] = await db
      .select()
      .from(operatorRequests)
      .where(eq(operatorRequests.id, res.body.id));
    expect(kept!.subject).toBe(`${tag} Audited with it`);
    expect(await messagesOf(res.body.id)).toHaveLength(2);

    // The nightly job (no actor) is listed in the administrative audit, with the platform's.
    await runRetentionOnce(new Date());
    const [byJob] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, AuditAction.PRIVACY_OPERATOR_REQUESTS_MINIMISED))
      .orderBy(sql`${auditLogs.occurredAt} DESC`)
      .limit(1);
    expect(byJob).toMatchObject({
      actorUserId: null,
      metadata: { counts: { operator_requests: 1, operator_request_messages: 2 } },
    });
    const listed = await api()
      .get('/api/v1/admin/audit')
      .query({ category: 'platform', pageSize: 100 })
      .set(bearer(admin.token));
    expect(listed.body.items.map((i: { id: string }) => i.id)).toContain(byJob!.id);
  });

  it('keeps the emptied request in the lists, closed for good: every write is refused', async () => {
    const mine = await api()
      .get('/api/v1/operator-requests')
      .query({ status: 'RESOLVED', pageSize: 100 })
      .set(bearer(director.token));
    expect(mine.status).toBe(200);
    expect(mine.body.items.find((r: { id: string }) => r.id === oldId)).toMatchObject({
      subject: '',
      status: 'RESOLVED',
      reference: expect.stringMatching(/^REQ-/),
    });
    const inbox = await api()
      .get('/api/v1/admin/requests')
      .query({ facilityId: w.facility.id, status: 'RESOLVED', pageSize: 100 })
      .set(bearer(admin.token));
    expect(inbox.status).toBe(200);
    expect(inbox.body.items.find((r: { id: string }) => r.id === oldId)).toMatchObject({
      subject: '',
      status: 'RESOLVED',
      reference: expect.stringMatching(/^REQ-/),
    });
    const detail = await api()
      .get(`/api/v1/operator-requests/${oldId}`)
      .set(bearer(director.token));
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ subject: '', status: 'RESOLVED', messages: [] });

    // A reply from the facility, any answer of the operator, any status: refused with the
    // reason, and nothing is added, changed or notified.
    const since = new Date();
    const adminPost = (path: string, body: Record<string, unknown>) =>
      api().post(`/api/v1/admin/requests/${oldId}${path}`).set(bearer(admin.token)).send(body);
    const writes = [
      () =>
        api()
          .post(`/api/v1/operator-requests/${oldId}/messages`)
          .set(bearer(director.token))
          .send({ body: 'One more question about this.' }),
      () => adminPost('/messages', { body: 'An answer, status as it is.' }),
      () => adminPost('/messages', { body: 'An answer, waiting.', status: 'WAITING_CUSTOMER' }),
      () => adminPost('/messages', { body: 'An answer, resolved.', status: 'RESOLVED' }),
      () => adminPost('/status', { status: 'OPEN' }),
      () => adminPost('/status', { status: 'WAITING_CUSTOMER' }),
      () => adminPost('/status', { status: 'RESOLVED' }),
    ];
    for (const write of writes) {
      const res = await write();
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'CONFLICT',
        message: 'This request was emptied after three years and is closed; write a new request.',
      });
    }
    expect(await messagesOf(oldId)).toHaveLength(0);
    const [row] = await db.select().from(operatorRequests).where(eq(operatorRequests.id, oldId));
    expect(row).toMatchObject({ status: 'RESOLVED', subject: '' });
    const told = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, director.id), gt(notifications.createdAt, since)));
    expect(told).toEqual([]);
  });

  it('never removes an answer written after the request was resolved: it opens or resolves it anew', async () => {
    const reopened = await create(`${tag} Answered late`);
    const resolvedAgain = await create(`${tag} Resolved again`);
    for (const r of [reopened, resolvedAgain]) {
      expect((await answerAndResolve(r.body.id)).status).toBe(201);
      await db
        .update(operatorRequests)
        .set({ resolvedAt: ago(1200) })
        .where(eq(operatorRequests.id, r.body.id));
    }
    // "Leave the status as it is" on a resolved request: the request waits for the facility.
    const late = await api()
      .post(`/api/v1/admin/requests/${reopened.body.id}/messages`)
      .set(bearer(admin.token))
      .send({ body: 'One more thing about your invoice.' });
    expect(late.status).toBe(201);
    expect(late.body).toMatchObject({ status: 'WAITING_CUSTOMER', resolvedAt: null });
    // Resolved with the answer: resolved again from now, so its three years start again.
    const closing = await api()
      .post(`/api/v1/admin/requests/${resolvedAgain.body.id}/messages`)
      .set(bearer(admin.token))
      .send({ body: 'Corrected once more.', status: 'RESOLVED' });
    expect(closing.status).toBe(201);
    expect(closing.body.status).toBe('RESOLVED');
    expect(Date.now() - new Date(closing.body.resolvedAt).getTime()).toBeLessThan(60_000);

    const preview = await runRetentionOnce(new Date(), { dryRun: true });
    const run = await runRetentionOnce(new Date());
    expect(countOf(run, 'OPERATOR_REQUESTS')).toBe(countOf(preview, 'OPERATOR_REQUESTS'));
    for (const r of [reopened, resolvedAgain]) {
      const [row] = await db
        .select()
        .from(operatorRequests)
        .where(eq(operatorRequests.id, r.body.id));
      expect(row!.subject).toMatch(new RegExp(`^${tag}`));
      expect(await messagesOf(r.body.id)).toHaveLength(3);
    }
  });

  it('locks what it empties: a reply committed meanwhile keeps the whole conversation', async () => {
    const res = await create(`${tag} Reply during the run`);
    const id = res.body.id as string;
    expect((await answerAndResolve(id)).status).toBe(201);
    await db
      .update(operatorRequests)
      .set({ resolvedAt: ago(1200) })
      .where(eq(operatorRequests.id, id));
    // The facility writes again while the job runs: its transaction holds the request.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM operator_requests WHERE id = $1 FOR UPDATE', [id]);
      await client.query(
        `INSERT INTO operator_request_messages (request_id, author_id, from_operator, body)
         VALUES ($1, $2, false, 'Follow-up from the facility')`,
        [id, director.id],
      );
      await client.query(
        `UPDATE operator_requests SET status = 'OPEN', resolved_at = NULL, updated_at = now()
          WHERE id = $1`,
        [id],
      );
      const running = runRetentionOnce(new Date());
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await client.query('COMMIT');
      await running;
    } finally {
      client.release();
    }
    const [row] = await db.select().from(operatorRequests).where(eq(operatorRequests.id, id));
    expect(row).toMatchObject({ status: 'OPEN', subject: `${tag} Reply during the run` });
    expect(await messagesOf(id)).toHaveLength(3);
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

describe('the privacy notice', () => {
  /**
   * Every file of the web app that keeps something in the browser, with what the notice's
   * "Cookies and storage on your device" says of it. A new one fails here: describe it in the
   * notice (all three languages) and add it to this list.
   */
  const STORAGE = {
    'public/sw.js': 'the copy of the application (Cache Storage), installed or not',
    'src/main.tsx': 'registers that service worker on every visit',
    'src/api/client.ts': 'when the sign-in was last renewed (localStorage)',
    'src/auth/adminIdle.ts': "an administrator's last activity (localStorage)",
    'src/auth/AuthContext.tsx': 'whose record a guardian is viewing (sessionStorage)',
    'src/components/SideNav.tsx': 'the menu modules kept open (localStorage)',
    'src/i18n/index.tsx': 'the language (localStorage)',
    'src/i18n/LanguageSwitcher.tsx': 'a language chosen before signing in (sessionStorage)',
  };

  function filesUnder(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)],
    );
  }

  it('describes everything the web app keeps in the browser', () => {
    const web = fileURLToPath(new URL('../../web/', import.meta.url));
    const keeping = [...filesUnder(join(web, 'src')), ...filesUnder(join(web, 'public'))]
      .filter((f) => /\.(tsx?|js)$/.test(f))
      .filter((f) =>
        /localStorage|sessionStorage|indexedDB|document\.cookie|caches\.|serviceWorker/.test(
          readFileSync(f, 'utf8'),
        ),
      )
      .map((f) => relative(web, f).split(sep).join('/'))
      .sort();
    expect(keeping).toEqual(Object.keys(STORAGE).sort());
    for (const locale of ['en', 'sq', 'sr'] as const) {
      const body = LEGAL_TEMPLATES.PRIVACY[locale].body;
      // The copy of the application is kept whether or not Pacient is installed as an app.
      expect(body).toMatch(/offline|pa internet|niste na mreži/);
      expect(body).not.toMatch(
        /when you install Pacient as an app|kur e instaloni Pacient si aplikacion|kada Pacient instalirate kao aplikaciju/,
      );
      // The sign-in timing and the guardian's choice are named too.
      expect(body).toMatch(/sign-in was last renewed|hyrja juaj|prijava poslednji put obnovljena/);
      expect(body).toMatch(/for guardians|për kujdestarët|za staratelje/);
    }
  });
});
