import { and, asc, eq, inArray, lte, max, sql } from 'drizzle-orm';
import { db, type Executor } from '../../db/client.js';
import {
  facilities,
  facilityBillingProfiles,
  organizationAcceptances,
  subscriptions,
} from '../../db/schema.js';
import {
  ORGANIZATION_LEGAL_KINDS,
  type OrganizationLegalKind,
} from '../platform/platform.service.js';
import { CUSTOMER_STATUSES, pendingFacilities } from './agreements.routes.js';

/**
 * How ready a new customer is to work in Pacient – computed, never stored, from operational facts
 * about accounts and the contract only: who has an account and when it was activated, two-step
 * sign-in, the billing details, the agreements, when staff last signed in. Nothing clinical is read
 * (no patient, no record, no audit trail of patients), so the operator may see it (ADMIN never
 * sees clinical data) and directors see the same steps as "Getting started". Readiness never
 * restricts anything (H74): it is a checklist, not a gate. Round 3, builder C1.
 *
 * The steps:
 *  - DIRECTOR_INVITED / DIRECTOR_ACTIVATED / DIRECTOR_TWO_STEP: an active director account
 *    exists, has been activated, and has two-step sign-in on (the earliest such director's dates);
 *  - BILLING_DETAILS (customers only): legal name, business number (NUI) and billing address –
 *    what an invoice to the facility needs. Billing e-mails are optional: the directors receive the
 *    documents anyway;
 *  - AGREEMENTS (customers only): no agreement waits for the facility's acceptance (the rule of the
 *    directors' notice, agreements.routes.ts pendingFacilities);
 *  - STAFF_ACTIVATED: at least STAFF_TARGET staff other than directors invited and activated;
 *  - STAFF_SIGN_IN: one of them signed in within the last RECENT_SIGN_IN_DAYS days.
 * The downtime module records generated and downloaded packs, not printed ones, so "downtime pack
 * printed" is not a step. A customer is a facility the agreements are with (an active facility
 * whose subscription has not ended); billing details and agreements are not asked of others.
 */

/** Staff (other than directors) a facility should have invited and activated. */
export const STAFF_TARGET = 3;
/** A staff sign-in this recent shows the facility is working in Pacient. */
export const RECENT_SIGN_IN_DAYS = 7;
/** Trials ending this soon while not ready are listed on the operator's overview. */
export const TRIAL_ENDING_DAYS = 14;

export const READINESS_STEPS = [
  'DIRECTOR_INVITED',
  'DIRECTOR_ACTIVATED',
  'DIRECTOR_TWO_STEP',
  'BILLING_DETAILS',
  'AGREEMENTS',
  'STAFF_ACTIVATED',
  'STAFF_SIGN_IN',
] as const;
export type ReadinessStepKey = (typeof READINESS_STEPS)[number];

/** Billing details an invoice to the facility needs. */
const BILLING_FIELDS = ['legalName', 'businessNumber', 'billingAddress'] as const;
type BillingField = (typeof BILLING_FIELDS)[number];

export interface ReadinessStep {
  key: ReadinessStepKey;
  done: boolean;
  /**
   * When it was done; for STAFF_SIGN_IN the latest staff sign-in, also when it is too old. Always
   * null for BILLING_DETAILS (the details can be edited later; see below).
   */
  date: Date | null;
  /**
   * STAFF_ACTIVATED: `count` staff other than directors who have activated their accounts, of
   * `target`; `invited` all active staff accounts other than directors, activated or not (so
   * `invited` − `count` are still waiting to activate).
   */
  count?: number;
  target?: number;
  invited?: number;
  /** STAFF_SIGN_IN: how recent a sign-in must be. */
  days?: number;
  /** BILLING_DETAILS: the fields still empty; AGREEMENTS: the agreements still to accept. */
  missing?: string[];
}

export interface Readiness {
  facilityId: string;
  /** Billing details and agreements are asked of customers only. */
  customer: boolean;
  /** Steps done of all steps, rounded down: 100 only when every step is done. */
  percent: number;
  complete: boolean;
  steps: ReadinessStep[];
}

type AccountFacts = {
  facility_id: string;
  director_invited_at: Date | null;
  director_activated_at: Date | null;
  director_two_step_at: Date | null;
  staff_invited: number;
  staff_activated: number;
  staff_ready_at: Date | null;
  staff_last_sign_in: Date | null;
};

const idList = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * Accounts of the facilities, active ones only (a disabled account is not part of the team):
 * directors' dates, and staff counts. Patients never count. An account is activated once it has a
 * password; the date is when the link that activated it was used, whichever invitation it came
 * from. That is the account's newest activation link: sending an invitation again stamps the
 * earlier links as used (so they stop working) and issues a newer one, and it is refused once the
 * account is activated – so the earlier links' stamps are renewal times, never the activation.
 * Accounts created with a password (as by the seed) count from their creation.
 *
 * The tokens are read in one grouped pass for the accounts of these facilities, through the
 * index on (user_id, purpose): one_time_tokens holds every portal invitation and password reset
 * and is never purged, so a lookup per account without it would scan the table each time. Exported
 * for the test that checks the plan.
 */
export const accountFactsQuery = (ids: string[]) => sql`
    WITH staff AS (
      SELECT u.id,
             u.facility_id,
             u.role = 'DIRECTOR' AS director,
             u.password_hash IS NOT NULL AS activated,
             u.created_at,
             u.mfa_enabled_at,
             u.last_login_at
        FROM users u
       WHERE u.facility_id IN (${idList(ids)})
         AND u.is_active
         AND u.role NOT IN ('PATIENT', 'ADMIN', 'MINISTRY')
    ),
    activations AS (
      SELECT t.user_id,
             (array_agg(t.used_at ORDER BY t.created_at DESC, t.id DESC))[1] AS used_at
        FROM one_time_tokens t
       WHERE t.purpose = 'ACCOUNT_ACTIVATION'
         AND t.user_id IN (SELECT id FROM staff)
       GROUP BY t.user_id
    ),
    accounts AS (
      SELECT s.*, coalesce(a.used_at, s.created_at) AS activated_at
        FROM staff s
        LEFT JOIN activations a ON a.user_id = s.id
    )
    SELECT facility_id,
           min(created_at) FILTER (WHERE director) AS director_invited_at,
           min(activated_at) FILTER (WHERE director AND activated) AS director_activated_at,
           min(mfa_enabled_at) FILTER (WHERE director AND activated) AS director_two_step_at,
           (count(*) FILTER (WHERE NOT director))::int AS staff_invited,
           (count(*) FILTER (WHERE NOT director AND activated))::int AS staff_activated,
           (array_agg(activated_at ORDER BY activated_at)
              FILTER (WHERE NOT director AND activated))[${sql.raw(String(STAFF_TARGET))}]
             AS staff_ready_at,
           max(last_login_at) FILTER (WHERE NOT director) AS staff_last_sign_in
      FROM accounts
     GROUP BY facility_id`;

async function accountFacts(executor: Executor, ids: string[]) {
  const { rows } = await executor.execute<AccountFacts>(accountFactsQuery(ids));
  return new Map(rows.map((r) => [r.facility_id, r]));
}

const asDate = (v: Date | string | null | undefined) =>
  v === null || v === undefined ? null : v instanceof Date ? v : new Date(v);

/** Readiness of several facilities at once (the facility list computes it for every row). */
export async function readinessOf(
  facilityIds: string[],
  now = new Date(),
  executor: Executor = db,
): Promise<Map<string, Readiness>> {
  const ids = [...new Set(facilityIds)];
  const result = new Map<string, Readiness>();
  if (!ids.length) return result;
  const known = await executor
    .select({
      id: facilities.id,
      isActive: facilities.isActive,
      status: subscriptions.status,
    })
    .from(facilities)
    .leftJoin(subscriptions, eq(subscriptions.facilityId, facilities.id))
    .where(inArray(facilities.id, ids));
  const customers = known
    .filter(
      (f) =>
        f.isActive &&
        f.status !== null &&
        (CUSTOMER_STATUSES as readonly string[]).includes(f.status),
    )
    .map((f) => f.id);
  const accounts = await accountFacts(executor, ids);
  const profiles = customers.length
    ? await executor
        .select()
        .from(facilityBillingProfiles)
        .where(inArray(facilityBillingProfiles.facilityId, customers))
    : [];
  const profileOf = new Map(profiles.map((p) => [p.facilityId, p]));
  const pendingByKind = new Map<OrganizationLegalKind, Set<string>>();
  for (const kind of ORGANIZATION_LEGAL_KINDS) {
    pendingByKind.set(kind, await pendingFacilities(kind, customers, executor));
  }
  const accepted = customers.length
    ? await executor
        .select({
          facilityId: organizationAcceptances.facilityId,
          at: max(organizationAcceptances.acceptedAt),
        })
        .from(organizationAcceptances)
        .where(inArray(organizationAcceptances.facilityId, customers))
        .groupBy(organizationAcceptances.facilityId)
    : [];
  const acceptedAt = new Map(accepted.map((a) => [a.facilityId, a.at]));
  const recentSince = now.getTime() - RECENT_SIGN_IN_DAYS * 86_400_000;

  for (const f of known) {
    const a = accounts.get(f.id);
    const customer = customers.includes(f.id);
    const steps: ReadinessStep[] = [];
    const invitedAt = asDate(a?.director_invited_at);
    const activatedAt = asDate(a?.director_activated_at);
    const twoStepAt = asDate(a?.director_two_step_at);
    steps.push({ key: 'DIRECTOR_INVITED', done: invitedAt !== null, date: invitedAt });
    steps.push({ key: 'DIRECTOR_ACTIVATED', done: activatedAt !== null, date: activatedAt });
    steps.push({ key: 'DIRECTOR_TWO_STEP', done: twoStepAt !== null, date: twoStepAt });
    if (customer) {
      const profile = profileOf.get(f.id);
      const missing: BillingField[] = BILLING_FIELDS.filter((field) => !profile?.[field]?.trim());
      // Never dated: the profile keeps only the time of its last change, and any later edit (a
      // contact name, a billing e-mail) would pass for the day the details were completed. Its
      // audit entries name the fields that changed, not their values, so the day the three were
      // first filled in cannot be told either.
      steps.push({ key: 'BILLING_DETAILS', done: missing.length === 0, date: null, missing });
      const pending = ORGANIZATION_LEGAL_KINDS.filter((k) => pendingByKind.get(k)!.has(f.id));
      steps.push({
        key: 'AGREEMENTS',
        done: pending.length === 0,
        date: pending.length === 0 ? asDate(acceptedAt.get(f.id)) : null,
        missing: pending,
      });
    }
    const activated = a?.staff_activated ?? 0;
    steps.push({
      key: 'STAFF_ACTIVATED',
      done: activated >= STAFF_TARGET,
      date: asDate(a?.staff_ready_at),
      count: activated,
      target: STAFF_TARGET,
      invited: a?.staff_invited ?? 0,
    });
    const lastSignIn = asDate(a?.staff_last_sign_in);
    steps.push({
      key: 'STAFF_SIGN_IN',
      done: lastSignIn !== null && lastSignIn.getTime() >= recentSince,
      date: lastSignIn,
      days: RECENT_SIGN_IN_DAYS,
    });
    const done = steps.filter((s) => s.done).length;
    result.set(f.id, {
      facilityId: f.id,
      customer,
      percent: Math.floor((done * 100) / steps.length),
      complete: done === steps.length,
      steps,
    });
  }
  return result;
}

/** One facility's readiness; null when there is no such facility. */
export async function facilityReadiness(facilityId: string, now = new Date()) {
  return (await readinessOf([facilityId], now)).get(facilityId) ?? null;
}

/** Readiness in per cent per facility, for the facility list. */
export async function readinessPercents(facilityIds: string[], now = new Date()) {
  const all = await readinessOf(facilityIds, now);
  return new Map([...all].map(([id, r]) => [id, r.percent]));
}

/**
 * "Trial ending, not ready": active facilities whose trial ends within TRIAL_ENDING_DAYS (or has
 * ended while the subscription still waits to be activated) and that are not ready yet, the
 * soonest first, with the steps still open.
 */
export async function trialsEndingNotReady(now = new Date()) {
  const until = new Date(now.getTime() + TRIAL_ENDING_DAYS * 86_400_000);
  const trials = await db
    .select({
      facilityId: facilities.id,
      facilityName: facilities.name,
      facilityCode: facilities.code,
      trialEndsAt: subscriptions.trialEndsAt,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
    })
    .from(subscriptions)
    .innerJoin(facilities, eq(facilities.id, subscriptions.facilityId))
    .where(
      and(
        eq(subscriptions.status, 'TRIAL'),
        eq(facilities.isActive, true),
        lte(subscriptions.trialEndsAt, until),
      ),
    )
    .orderBy(asc(subscriptions.trialEndsAt), asc(facilities.name));
  const readiness = await readinessOf(
    trials.map((t) => t.facilityId),
    now,
  );
  return trials
    .map((t) => {
      const r = readiness.get(t.facilityId)!;
      return {
        ...t,
        readinessPercent: r.percent,
        open: r.steps.filter((s) => !s.done).map((s) => s.key),
      };
    })
    .filter((t) => t.readinessPercent < 100);
}
