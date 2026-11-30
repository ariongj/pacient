import { and, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { isTest } from '../../config/env.js';
import { db, type Executor } from '../../db/client.js';
import { operatorRequestMessages, operatorRequests, retentionPolicies } from '../../db/schema.js';
import type { AuthContext } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { audit, AuditAction, type AuditActionValue } from '../audit/audit.service.js';
import { recordRun, registerWorker } from '../../lib/worker-runs.js';

/**
 * Retention of OPERATIONAL data (Law No. 06/L-082 on Protection of Personal Data, art. 4 –
 * storage limitation). Clinical records are NOT handled here: they are kept for the period the
 * health-records legislation requires and are never purged by this job. The audit trail is
 * append-only and is never purged either (archive it instead – see docs/PRIVACY.md). Neither are
 * billing records (billing details, invoices, credit notes, payments, subscription history): they
 * are kept for the statutory accounting period.
 *
 * Every category below is a fixed, reviewed SQL statement; the Ministry can change how many days
 * are kept and switch a category off, never what it deletes. Rows linked to a patient under an
 * active legal hold are always skipped. The audit trail is not rewritten by any category: an
 * audited action keeps its entry (with the request's IP address and browser, where it recorded
 * them) under the audit rules, whatever is later removed from the record itself.
 */
export type RetentionAction = 'PURGE' | 'ANONYMISE';

export interface RetentionCategory {
  category: string;
  /** English description (translated in the web app). */
  description: string;
  action: RetentionAction;
  defaultDays: number;
  legalBasis: string;
  /** WHERE clause selecting expired rows of `table`, for a given cut-off. */
  where: (cutoff: Date) => SQL;
  table: string;
  /**
   * Further tables with the same columns that the same SET applies to (counted together), each
   * with its own WHERE: the legal acceptances of users and the agreements of facilities are one
   * category, but only the first can be linked to a patient (and a legal hold).
   */
  alsoTables?: { table: string; where: (cutoff: Date) => SQL }[];
  /** SET clause for ANONYMISE. */
  set?: SQL;
  /**
   * The category's own statements instead of the plain DELETE or UPDATE, in the run's transaction:
   * returns the rows changed per table. The category's count is that of `table` (what the preview
   * counts with `where`); other tables, such as the messages of emptied requests, are counted in
   * its audit entry only.
   */
  run?: (tx: Executor, cutoff: Date) => Promise<Record<string, number>>;
  /**
   * Audited on its own as well when a run changes something (counts per table only, in the same
   * transaction): the operator's own records, listed in the administrative audit.
   */
  auditAction?: AuditActionValue;
}

/** Patient-user link: rows of users whose patient record is under an active legal hold. */
const userOnHold = (col: SQL) => sql`EXISTS (
  SELECT 1 FROM patients hp JOIN legal_holds lh ON lh.patient_id = hp.id AND lh.released_at IS NULL
  WHERE hp.user_id = ${col})`;
const patientOnHold = (col: SQL) =>
  sql`EXISTS (SELECT 1 FROM legal_holds lh WHERE lh.patient_id = ${col} AND lh.released_at IS NULL)`;

/**
 * Requests to the operator still to empty: resolved before the cut-off, with a subject or messages
 * left. Writing on a resolved request opens it again or resolves it again from then
 * (requests.routes.ts), so no message is younger than its request's resolution.
 */
const requestsToEmpty = (c: Date) =>
  sql`status = 'RESOLVED' AND resolved_at < ${c} AND (subject <> '' OR EXISTS (
    SELECT 1 FROM operator_request_messages m WHERE m.request_id = operator_requests.id))`;

const BASIS_OPERATIONAL =
  'Storage limitation (Law No. 06/L-082, art. 4): operational data is kept only as long as needed for the service.';

export const RETENTION_CATEGORIES: RetentionCategory[] = [
  {
    category: 'EMAIL_OUTBOX',
    description:
      'Delivered or failed email records (message bodies are already erased after sending)',
    action: 'PURGE',
    defaultDays: 90,
    legalBasis: BASIS_OPERATIONAL,
    table: 'email_outbox',
    // Messages that carried an invoice or credit note stay: their delivery records are billing
    // records, kept for the statutory accounting period (see docs/PRIVACY.md). A message
    // withdrawn before it went out (CANCELLED) is done with, like a failed one.
    where: (c) =>
      sql`status IN ('SENT', 'FAILED', 'CANCELLED') AND created_at < ${c} AND NOT ${userOnHold(sql`email_outbox.user_id`)}
        AND NOT EXISTS (SELECT 1 FROM billing_deliveries bd WHERE bd.email_outbox_id = email_outbox.id)`,
  },
  {
    category: 'SMS_OUTBOX',
    description: 'Delivered or failed SMS records (message texts are already erased after sending)',
    action: 'PURGE',
    defaultDays: 90,
    legalBasis: BASIS_OPERATIONAL,
    table: 'sms_outbox',
    where: (c) =>
      sql`status IN ('SENT', 'FAILED') AND created_at < ${c} AND NOT ${userOnHold(sql`sms_outbox.user_id`)}`,
  },
  {
    category: 'NOTIFICATIONS_READ',
    description: 'In-app notifications that were read',
    action: 'PURGE',
    defaultDays: 365,
    legalBasis: BASIS_OPERATIONAL,
    table: 'notifications',
    where: (c) =>
      sql`read_at IS NOT NULL AND read_at < ${c} AND NOT ${userOnHold(sql`notifications.user_id`)}`,
  },
  {
    category: 'REFRESH_TOKENS',
    description: 'Expired sign-in sessions',
    action: 'PURGE',
    defaultDays: 30,
    legalBasis: BASIS_OPERATIONAL,
    table: 'refresh_tokens',
    where: (c) => sql`expires_at < ${c} AND NOT ${userOnHold(sql`refresh_tokens.user_id`)}`,
  },
  {
    category: 'AUTH_CHALLENGES',
    description: 'Expired passkey challenges',
    action: 'PURGE',
    defaultDays: 1,
    legalBasis: BASIS_OPERATIONAL,
    table: 'auth_challenges',
    where: (c) => sql`expires_at < ${c} AND NOT ${userOnHold(sql`auth_challenges.user_id`)}`,
  },
  {
    category: 'PHONE_VERIFICATIONS',
    description: 'Mobile number verification codes',
    action: 'PURGE',
    defaultDays: 30,
    legalBasis: BASIS_OPERATIONAL,
    table: 'phone_verifications',
    where: (c) => sql`created_at < ${c} AND NOT ${userOnHold(sql`phone_verifications.user_id`)}`,
  },
  {
    category: 'KNOWN_DEVICES',
    description: 'Devices not used to sign in for a long time',
    action: 'PURGE',
    defaultDays: 730,
    legalBasis: BASIS_OPERATIONAL,
    table: 'known_devices',
    where: (c) => sql`last_seen_at < ${c} AND NOT ${userOnHold(sql`known_devices.user_id`)}`,
  },
  {
    category: 'VIDEO_SESSIONS',
    description: 'Technical records of ended video visits (the appointment and audit trail remain)',
    action: 'PURGE',
    defaultDays: 365,
    legalBasis: BASIS_OPERATIONAL,
    table: 'video_sessions',
    where: (c) => sql`status = 'ENDED' AND created_at < ${c} AND NOT EXISTS (
      SELECT 1 FROM appointments va WHERE va.id = video_sessions.appointment_id
        AND ${patientOnHold(sql`va.patient_id`)})`,
  },
  {
    category: 'INTEGRATION_RAW_MESSAGES',
    description:
      'Raw laboratory messages (the filed results remain; messages held for review are kept)',
    action: 'ANONYMISE',
    defaultDays: 730,
    legalBasis:
      'Data minimisation (Law No. 06/L-082, art. 4): the original message is no longer needed once its results are filed and reviewed.',
    table: 'integration_messages',
    set: sql`raw_sealed = NULL`,
    where: (c) => sql`raw_sealed IS NOT NULL AND status <> 'NEEDS_REVIEW' AND received_at < ${c}
      AND (patient_id IS NULL OR NOT ${patientOnHold(sql`integration_messages.patient_id`)})`,
  },
  // The operator's own records (round 3). Neither is about patients, but a user who accepted the
  // terms may be a patient's portal account.
  {
    category: 'ACCEPTANCE_NETWORK',
    description:
      'IP address and browser recorded with acceptances of the terms, the privacy notice and the facility agreements (the acceptance itself remains as proof)',
    action: 'ANONYMISE',
    defaultDays: 365,
    legalBasis:
      'Data minimisation (Law No. 06/L-082, art. 4): who accepted which version and when is the proof; the network data that came with it is needed only for a while.',
    table: 'legal_acceptances',
    // The only change the acceptances' database guard allows: both set to NULL, nothing else.
    set: sql`ip = NULL, user_agent = NULL`,
    where: (c) => sql`accepted_at < ${c} AND (ip IS NOT NULL OR user_agent IS NOT NULL)
      AND NOT ${userOnHold(sql`legal_acceptances.user_id`)}`,
    // A facility's acceptance of an agreement is not linked to a patient.
    alsoTables: [
      {
        table: 'organization_acceptances',
        where: (c) => sql`accepted_at < ${c} AND (ip IS NOT NULL OR user_agent IS NOT NULL)`,
      },
    ],
    auditAction: AuditAction.PRIVACY_ACCEPTANCE_NETWORK_MINIMISED,
  },
  {
    category: 'OPERATOR_REQUESTS',
    description:
      'Subject and messages of requests to the operator resolved long ago (the reference, category and dates remain)',
    action: 'ANONYMISE',
    defaultDays: 1095,
    legalBasis:
      'Storage limitation (Law No. 06/L-082, art. 4): a request is kept for three years after it was resolved, for questions and disputes about the service; its text is then removed.',
    table: 'operator_requests',
    where: requestsToEmpty,
    // The database lets messages go only while their request is resolved, and a blank subject
    // only on a resolved request: such a request is closed for good (the facility writes a new
    // one). The requests are locked first and only those are emptied: a reply committed while
    // the job waits for the lock has opened the request again, so the lock's re-check of status
    // and resolved_at leaves it out – and a reply that comes later finds it emptied and is
    // refused. Without the lock its earlier messages could go while the reply reopens it.
    run: async (tx, c) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`SELECT id FROM operator_requests WHERE ${requestsToEmpty(c)} ORDER BY id FOR UPDATE`,
      );
      const ids = rows.map((r) => r.id);
      if (!ids.length) return { operator_requests: 0, operator_request_messages: 0 };
      const messages = await tx
        .delete(operatorRequestMessages)
        .where(inArray(operatorRequestMessages.requestId, ids))
        .returning({ id: operatorRequestMessages.id });
      const emptied = await tx
        .update(operatorRequests)
        .set({ subject: '' })
        .where(
          and(
            inArray(operatorRequests.id, ids),
            eq(operatorRequests.status, 'RESOLVED'),
            lt(operatorRequests.resolvedAt, c),
          ),
        )
        .returning({ id: operatorRequests.id });
      return { operator_requests: emptied.length, operator_request_messages: messages.length };
    },
    auditAction: AuditAction.PRIVACY_OPERATOR_REQUESTS_MINIMISED,
  },
];

export const categoryByName = (name: string) =>
  RETENTION_CATEGORIES.find((c) => c.category === name);

/** Inserts missing policies with their defaults (idempotent; never overwrites Ministry edits). */
export async function ensureRetentionPolicies() {
  await db
    .insert(retentionPolicies)
    .values(
      RETENTION_CATEGORIES.map((c) => ({
        category: c.category,
        retainDays: c.defaultDays,
        action: c.action,
        legalBasis: c.legalBasis,
      })),
    )
    .onConflictDoNothing();
}

export interface RetentionRunResult {
  dryRun: boolean;
  ranAt: string;
  categories: { category: string; action: RetentionAction; retainDays: number; count: number }[];
  total: number;
}

/** Runs every active policy (or, with dryRun, only counts what would be affected). */
export async function runRetentionOnce(
  now = new Date(),
  opts: {
    dryRun?: boolean;
    actor?: Pick<AuthContext, 'userId' | 'role' | 'facilityId'> | null;
  } = {},
): Promise<RetentionRunResult> {
  await ensureRetentionPolicies();
  const policies = await db.select().from(retentionPolicies);
  const out: RetentionRunResult['categories'] = [];
  for (const p of policies) {
    const cat = categoryByName(p.category);
    if (!cat || !p.isActive) continue;
    const cutoff = new Date(now.getTime() - p.retainDays * 86_400_000);
    const tables = [{ table: cat.table, where: cat.where }, ...(cat.alsoTables ?? [])];
    let count = 0;
    if (opts.dryRun) {
      for (const t of tables) {
        const r = await db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM ${sql.identifier(t.table)} WHERE ${t.where(cutoff)}`,
        );
        count += r.rows[0]?.n ?? 0;
      }
    } else {
      // One transaction per category: the statements of a category (and its own audit entry)
      // happen together or not at all.
      count = await db.transaction(async (tx) => {
        let counts: Record<string, number> = {};
        if (cat.run) counts = await cat.run(tx, cutoff);
        else {
          for (const t of tables) {
            const table = sql.identifier(t.table);
            const r =
              cat.action === 'ANONYMISE' && cat.set
                ? await tx.execute(sql`UPDATE ${table} SET ${cat.set} WHERE ${t.where(cutoff)}`)
                : await tx.execute(sql`DELETE FROM ${table} WHERE ${t.where(cutoff)}`);
            counts[t.table] = r.rowCount ?? 0;
          }
        }
        // What the preview counts: the rows of the category's tables (for OPERATOR_REQUESTS the
        // requests; their messages are in the category's own audit entry).
        const total = tables.reduce((a, t) => a + (counts[t.table] ?? 0), 0);
        await tx
          .update(retentionPolicies)
          .set({ lastRunAt: now, lastRunCount: total })
          .where(eq(retentionPolicies.id, p.id));
        if (cat.auditAction && total > 0) {
          await audit(
            {
              action: cat.auditAction,
              actor: opts.actor ?? null,
              resourceType: 'retention',
              metadata: { counts, retainDays: p.retainDays },
            },
            tx,
          );
        }
        return total;
      });
    }
    out.push({ category: p.category, action: cat.action, retainDays: p.retainDays, count });
  }
  const total = out.reduce((a, c) => a + c.count, 0);
  if (!opts.dryRun) {
    await audit({
      action: AuditAction.RETENTION_RUN,
      actor: opts.actor ?? null,
      resourceType: 'retention',
      metadata: { counts: Object.fromEntries(out.map((c) => [c.category, c.count])), total },
    });
  }
  return { dryRun: Boolean(opts.dryRun), ranAt: now.toISOString(), categories: out, total };
}

/* ------------------------------------------------------------------ nightly worker */

const RUN_HOUR_LOCAL = 2; // 02:00–02:59 Kosovo time
let timer: ReturnType<typeof setInterval> | null = null;
let lastRunDay: string | null = null;

const localParts = (d: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Belgrade',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
};

/** Checks every 15 minutes and runs once per night between 02:00 and 03:00 local time. */
export function startRetentionWorker() {
  if (isTest || timer) return;
  // Checked every 15 minutes, it runs once a day (02:00 Kosovo time).
  registerWorker('retention', 24 * 60 * 60_000);
  timer = setInterval(() => {
    const { day, hour } = localParts(new Date());
    if (hour !== RUN_HOUR_LOCAL || lastRunDay === day) return;
    lastRunDay = day;
    void recordRun('retention', () => runRetentionOnce()).then(
      (r) => r && logger.info({ total: r.total }, 'Retention run completed'),
    );
  }, 15 * 60_000);
  timer.unref();
}

export function stopRetentionWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}
