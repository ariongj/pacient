import { Router, type Request } from 'express';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Executor } from '../../db/client.js';
import {
  subscriptionChangeRequests,
  subscriptionPlans,
  subscriptions,
  type SubscriptionChangePayload,
} from '../../db/schema.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import {
  parse,
  requestMeta,
  requireAuth,
  type AuthContext,
  type RequestMeta,
} from '../../lib/http.js';
import { paginated, PaginationSchema, toOffset } from '../../lib/pagination.js';
import { audit, AuditAction } from '../audit/audit.service.js';
import { assertNoPatientData } from '../requests/requests.service.js';
import {
  applyChange,
  CHANGE_STATUSES,
  changeBlocker,
  forAdmin,
  forDirector,
  listChangeRequests,
  notifyDecision,
  pendingCount,
  reactivateActionOf,
  type ChangeRequest,
} from './change-requests.js';
import { facilityReadiness, trialsEndingNotReady } from './readiness.js';
import type { Subscription } from './subscriptions.service.js';

/**
 * Directors ask, the operator decides: requests to change a facility's subscription
 * (subscription_change_requests), and how ready a new customer is. A request never restricts
 * anything (H74); approving applies the change through the subscription logic, with its history
 * and audit, in the same transaction (H76). Round 3, builder C1.
 *
 * `changeRequestsDirectorRouter` is mounted on /subscription (authenticated, DIRECTOR of the own
 * facility only):
 *   GET  /subscription/plans – the plan comparison (active plans, prices, seats; the current one).
 *   GET  /subscription/change-requests, POST /subscription/change-requests (409 when one of that
 *        kind is pending), POST /subscription/change-requests/:id/withdraw.
 *   GET  /subscription/readiness – the "Getting started" steps of the own facility.
 *
 * `changeRequestsAdminRouter` is mounted on /admin (authenticated, ADMIN only):
 *   GET  /admin/change-requests (the queue), POST /admin/change-requests/:id/approve and /decline.
 *   GET  /admin/organizations/:facilityId/readiness – operational counts only, never clinical.
 *   GET  /admin/readiness/trials-ending – trials ending within 14 days that are not ready.
 *
 * Audit: subscription.change_requested and .change_withdrawn are the facility's actions;
 * .change_approved and .change_declined the administrator's (in the administrative audit, with
 * the subscription as their target). The change itself is audited by changes.ts as
 * billing.subscription.changed in the same transaction. Notes are never in the audit – neither the
 * director's nor the operator's, also not as the reason of an approved cancellation.
 *
 * A request the system closed (CLOSED: its subscription ended, was started again, has an agreed
 * end of the service, or the operator made that change by hand) is listed with its note and can no
 * longer be decided or withdrawn.
 */
export const changeRequestsDirectorRouter = Router();
export const changeRequestsAdminRouter = Router();

const IdParam = z.object({ id: z.string().uuid() });
const FacilityParam = z.object({ facilityId: z.string().uuid() });
/** Empty is no note. */
const OptionalNote = z
  .string()
  .trim()
  .max(1000)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
/** As the administrator's reasons for cancelling or suspending. */
const Reason = z.string().trim().min(5).max(1000);

/**
 * One form per kind. More seats: the number of staff accounts the facility wants in total. A
 * cancellation is always at the end of the period, and needs a reason, as the operator's own
 * cancellation does (it goes into the history).
 */
const CreateInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('PLAN'), planId: z.string().uuid(), note: OptionalNote }),
  z.object({
    kind: z.literal('SEATS'),
    seats: z.number().int().min(1).max(100_000),
    note: OptionalNote,
  }),
  z.object({ kind: z.literal('CYCLE'), cycle: z.enum(['MONTHLY', 'YEARLY']), note: OptionalNote }),
  z.object({ kind: z.literal('CANCEL'), note: Reason }),
  z.object({ kind: z.literal('REACTIVATE'), note: OptionalNote }),
]);
type CreateValues = z.infer<typeof CreateInput>;

/**
 * What is stored as asked: only the fields of the kind. Reactivating means lifting the suspension
 * or withdrawing the scheduled cancellation, whichever the subscription had when the director
 * asked (what their form told them); approving does exactly that, or is refused.
 */
function payloadOf(input: CreateValues, s: Subscription): SubscriptionChangePayload {
  switch (input.kind) {
    case 'PLAN':
      return { planId: input.planId };
    case 'SEATS':
      return { seats: input.seats };
    case 'CYCLE':
      return { cycle: input.cycle };
    case 'CANCEL':
      return { atPeriodEnd: true };
    case 'REACTIVATE': {
      const action = reactivateActionOf(s);
      return action ? { action } : {};
    }
  }
}

const PENDING_EXISTS =
  'A request of this kind is already waiting for the service operator. Withdraw it to ask again.';

const isPendingDuplicate = (err: unknown) => {
  const e = err as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  const code = e?.cause?.code ?? e?.code;
  const constraint = e?.cause?.constraint ?? e?.constraint;
  return code === '23505' && constraint === 'subscription_change_requests_pending_uq';
};

/* ------------------------------------------------------------------ directors ---------------- */

function ownFacility(req: Request) {
  const ctx = requireAuth(req);
  if (!ctx.facilityId) throw forbidden();
  return { ctx, facilityId: ctx.facilityId };
}

/**
 * The plans a director can compare: the active ones with their catalogue prices and seat limits,
 * and the facility's own plan, marked, even when it is no longer offered. The price agreed with
 * the facility is on its subscription page ("Your plan"); the catalogue price may differ.
 */
changeRequestsDirectorRouter.get('/plans', async (req, res) => {
  const { facilityId } = ownFacility(req);
  const [own] = await db
    .select({ planId: subscriptions.planId })
    .from(subscriptions)
    .where(eq(subscriptions.facilityId, facilityId));
  const plans = await db
    .select()
    .from(subscriptionPlans)
    .orderBy(asc(subscriptionPlans.sortOrder), asc(subscriptionPlans.monthlyPriceCents));
  res.json({
    items: plans
      .filter((p) => p.isActive || p.id === own?.planId)
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        monthlyPriceCents: p.monthlyPriceCents,
        yearlyPriceCents: p.yearlyPriceCents,
        currency: p.currency,
        seatLimit: p.seatLimit,
        features: p.features,
        isActive: p.isActive,
        current: p.id === own?.planId,
      })),
  });
});

/** The facility's requests: pending first, then the decided ones (the latest 50). */
changeRequestsDirectorRouter.get('/change-requests', async (req, res) => {
  const { facilityId } = ownFacility(req);
  const rows = await listChangeRequests(
    eq(subscriptionChangeRequests.facilityId, facilityId),
    50,
    0,
  );
  res.json({ items: rows.map(forDirector) });
});

/**
 * A director asks for a change. Refused (409, saying why) when the facility has no subscription,
 * when the change is not possible now (changeBlocker), or while a request of the same kind is
 * pending (also when two arrive at once: the partial unique index decides). The note must not
 * name a patient (as requests to the operator). Audited with the kind and what was asked, never
 * the note.
 */
changeRequestsDirectorRouter.post('/change-requests', async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const input = parse(CreateInput, req.body);
  if (input.note) assertNoPatientData({ note: input.note });
  const meta = requestMeta(req);
  let id: string;
  try {
    id = await db.transaction(async (tx) => {
      const [s] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.facilityId, facilityId));
      if (!s) {
        throw conflict('Your facility has no subscription yet. Contact the service operator.');
      }
      const payload = payloadOf(input, s);
      const blocker = await changeBlocker(tx, s, input.kind, payload);
      if (blocker) throw conflict(blocker);
      const [pending] = await tx
        .select({ id: subscriptionChangeRequests.id })
        .from(subscriptionChangeRequests)
        .where(
          and(
            eq(subscriptionChangeRequests.subscriptionId, s.id),
            eq(subscriptionChangeRequests.kind, input.kind),
            eq(subscriptionChangeRequests.status, 'PENDING'),
          ),
        );
      if (pending) throw conflict(PENDING_EXISTS);
      const [row] = await tx
        .insert(subscriptionChangeRequests)
        .values({
          facilityId,
          subscriptionId: s.id,
          requestedById: ctx.userId,
          kind: input.kind,
          payload,
          note: input.note,
        })
        .returning({ id: subscriptionChangeRequests.id });
      await audit(
        {
          action: AuditAction.SUBSCRIPTION_CHANGE_REQUESTED,
          actor: ctx,
          resourceType: 'subscription',
          resourceId: s.id,
          meta,
          metadata: { facilityId, requestId: row!.id, kind: input.kind, ...payload },
        },
        tx,
      );
      return row!.id;
    });
  } catch (err) {
    if (isPendingDuplicate(err)) throw conflict(PENDING_EXISTS);
    throw err;
  }
  const [row] = await listChangeRequests(eq(subscriptionChangeRequests.id, id), 1, 0);
  res.status(201).json(forDirector(row!));
});

/** Locks a request (and checks it is still pending) in the caller's transaction. */
async function lockPending(tx: Executor, id: string, where?: SQL): Promise<ChangeRequest> {
  const [request] = await tx
    .select()
    .from(subscriptionChangeRequests)
    .where(and(eq(subscriptionChangeRequests.id, id), where))
    .for('update');
  if (!request) throw notFound('Change request not found');
  if (request.status !== 'PENDING') {
    throw conflict(
      request.status === 'WITHDRAWN'
        ? 'This request was withdrawn.'
        : request.status === 'CLOSED'
          ? 'This request was closed without a decision.'
          : 'This request has already been decided.',
    );
  }
  return request;
}

/** A director withdraws a pending request of the facility (any of its directors may). */
changeRequestsDirectorRouter.post('/change-requests/:id/withdraw', async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const { id } = parse(IdParam, req.params);
  const meta = requestMeta(req);
  await db.transaction(async (tx) => {
    const request = await lockPending(
      tx,
      id,
      eq(subscriptionChangeRequests.facilityId, facilityId),
    );
    await tx
      .update(subscriptionChangeRequests)
      .set({ status: 'WITHDRAWN', decidedById: ctx.userId, decidedAt: new Date() })
      .where(eq(subscriptionChangeRequests.id, id));
    await audit(
      {
        action: AuditAction.SUBSCRIPTION_CHANGE_WITHDRAWN,
        actor: ctx,
        resourceType: 'subscription',
        resourceId: request.subscriptionId,
        meta,
        metadata: { facilityId, requestId: id, kind: request.kind },
      },
      tx,
    );
  });
  const [row] = await listChangeRequests(eq(subscriptionChangeRequests.id, id), 1, 0);
  res.json(forDirector(row!));
});

/** The "Getting started" steps of the director's own facility. */
changeRequestsDirectorRouter.get('/readiness', async (req, res) => {
  const { facilityId } = ownFacility(req);
  const readiness = await facilityReadiness(facilityId);
  if (!readiness) throw notFound('Facility not found');
  res.json(readiness);
});

/* ------------------------------------------------------------------ administrator ------------ */

const QueueQuery = PaginationSchema.extend({
  status: z.enum([...CHANGE_STATUSES, 'ALL']).default('PENDING'),
  facilityId: z.string().uuid().optional(),
});

/**
 * The queue: pending requests (the oldest first) or, with a status or ALL, the decided ones too,
 * optionally of one facility. `pending` counts every pending request (of the facility, with
 * facilityId), whatever the page shows.
 */
changeRequestsAdminRouter.get('/change-requests', async (req, res) => {
  const q = parse(QueueQuery, req.query);
  const ofFacility = q.facilityId
    ? eq(subscriptionChangeRequests.facilityId, q.facilityId)
    : undefined;
  const where = and(
    ofFacility,
    q.status === 'ALL' ? undefined : eq(subscriptionChangeRequests.status, q.status),
  );
  const { limit, offset } = toOffset(q);
  const rows = await listChangeRequests(where, limit, offset);
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(subscriptionChangeRequests)
    .where(where);
  res.json({
    ...paginated(rows.map(forAdmin), count?.n ?? 0, q),
    pending: await pendingCount(ofFacility),
  });
});

const ApproveInput = z.object({ note: OptionalNote });
const DeclineInput = z.object({ note: Reason });

/**
 * Runs a decision on a pending request with its subscription and then the request locked, the
 * audit entry and the directors' notification in the same transaction. Subscription first is the
 * order of every change of a subscription: a change by hand, an end or a restart locks it and then
 * closes its pending requests (closePendingChangeRequests), so the other order could deadlock. A
 * request decided or closed meanwhile is refused once its lock is ours. The request is decided
 * before the change is applied, so that nothing the change closes on its way can include it; a
 * refused or failed change rolls the decision back with it.
 */
async function decide(
  req: Request,
  decision: 'APPROVED' | 'DECLINED',
  note: string | null,
  apply?: (
    tx: Executor,
    s: Subscription,
    request: ChangeRequest,
    ctx: AuthContext,
    meta: RequestMeta,
  ) => Promise<void>,
) {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  const meta = requestMeta(req);
  await db.transaction(async (tx) => {
    // Which subscription a request is for never changes (database guard): read it unlocked.
    const [found] = await tx
      .select({ subscriptionId: subscriptionChangeRequests.subscriptionId })
      .from(subscriptionChangeRequests)
      .where(eq(subscriptionChangeRequests.id, id));
    if (!found) throw notFound('Change request not found');
    const [s] = await tx
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, found.subscriptionId))
      .for('update');
    if (!s) throw notFound('Subscription not found');
    const request = await lockPending(tx, id);
    await tx
      .update(subscriptionChangeRequests)
      .set({ status: decision, decidedById: ctx.userId, decidedAt: new Date(), decisionNote: note })
      .where(eq(subscriptionChangeRequests.id, id));
    if (apply) await apply(tx, s, request, ctx, meta);
    await audit(
      {
        action:
          decision === 'APPROVED'
            ? AuditAction.SUBSCRIPTION_CHANGE_APPROVED
            : AuditAction.SUBSCRIPTION_CHANGE_DECLINED,
        actor: ctx,
        resourceType: 'subscription',
        resourceId: s.id,
        meta,
        metadata: {
          facilityId: s.facilityId,
          requestId: id,
          kind: request.kind,
          ...request.payload,
        },
      },
      tx,
    );
    await notifyDecision(tx, request, decision);
  });
  const [row] = await listChangeRequests(eq(subscriptionChangeRequests.id, id), 1, 0);
  return forAdmin(row!);
}

/**
 * Approves a request: exactly the requested change is applied (applyChange), unless it is no
 * longer possible on the subscription as it is now (changeBlocker) – then 409 with the reason, and
 * the request stays pending for the administrator to decline with that reason.
 */
changeRequestsAdminRouter.post('/change-requests/:id/approve', async (req, res) => {
  const { note } = parse(ApproveInput, req.body ?? {});
  res.json(
    await decide(req, 'APPROVED', note, async (tx, s, request, ctx, meta) => {
      const blocker = await changeBlocker(tx, s, request.kind, request.payload);
      if (blocker) throw conflict(blocker);
      await applyChange(tx, s, request, note, ctx, meta);
    }),
  );
});

/** Declines a request with the reason, which the directors read. Nothing else changes. */
changeRequestsAdminRouter.post('/change-requests/:id/decline', async (req, res) => {
  const { note } = parse(DeclineInput, req.body);
  res.json(await decide(req, 'DECLINED', note));
});

changeRequestsAdminRouter.get('/organizations/:facilityId/readiness', async (req, res) => {
  const { facilityId } = parse(FacilityParam, req.params);
  const readiness = await facilityReadiness(facilityId);
  if (!readiness) throw notFound('Facility not found');
  res.json(readiness);
});

/** "Trial ending, not ready" on the platform overview. */
changeRequestsAdminRouter.get('/readiness/trials-ending', async (_req, res) => {
  res.json({ items: await trialsEndingNotReady() });
});
