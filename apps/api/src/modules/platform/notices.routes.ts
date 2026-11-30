import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { platformNotices, users } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parse, requestMeta, requireAuth } from '../../lib/http.js';
import { paginated, PaginationSchema, toOffset } from '../../lib/pagination.js';
import { audit, AuditAction } from '../audit/audit.service.js';
import {
  ANNOUNCEMENT_IS_REMINDER_MS,
  isCurrent,
  NOTICE_KINDS,
  NOTICE_TEXT_MAX,
  tellDirectorsAndMinistry,
  type NoticeRow,
} from './notices.service.js';

/**
 * Notices and maintenance windows for every user (platform_notices), published by the platform
 * administrator. Anyone sees the current ones through GET /platform/info (platform.routes.ts), in
 * their language with Albanian as the fallback, signed in or not. Publishing and withdrawing are
 * audited in the same transaction (H76). Round 3, builder C2.
 *
 * `noticesAdminRouter` is mounted on /admin/notices (authenticated, ADMIN only):
 *   GET  /admin/notices – current, upcoming and past notices.
 *   POST /admin/notices – publish (kind, tone, start, end, texts sq/sr/en; optionally e-mail the
 *        directors and the Ministry).
 *   POST /admin/notices/:id/withdraw
 *
 * Neither asks for the password again: a notice changes what users read, not where money goes or
 * who can sign in, and an urgent one (an incident) must not wait for it.
 */
export const noticesAdminRouter = Router();

const IdParam = z.object({ id: z.string().uuid() });
const author = alias(users, 'notice_author');
const withdrawer = alias(users, 'notice_withdrawer');

type NoticeState = 'CURRENT' | 'UPCOMING' | 'PAST' | 'WITHDRAWN';

const stateOf = (n: NoticeRow, now: Date): NoticeState =>
  n.withdrawnAt
    ? 'WITHDRAWN'
    : isCurrent(n, now)
      ? 'CURRENT'
      : n.startsAt > now
        ? 'UPCOMING'
        : 'PAST';

/** A notice as the administrator's page shows it: every language, who published or withdrew it. */
const present = (
  n: NoticeRow & { createdByName: string | null; withdrawnByName: string | null },
  now = new Date(),
) => ({ ...n, state: stateOf(n, now) });

async function listNotices(where: SQL | undefined, order: SQL[], limit?: number, offset = 0) {
  const now = new Date();
  const query = db
    .select({
      notice: platformNotices,
      createdByName: author.fullName,
      withdrawnByName: withdrawer.fullName,
    })
    .from(platformNotices)
    .leftJoin(author, eq(author.id, platformNotices.createdById))
    .leftJoin(withdrawer, eq(withdrawer.id, platformNotices.withdrawnById))
    .where(where)
    .orderBy(...order)
    .offset(offset);
  const rows = await (limit === undefined ? query : query.limit(limit));
  return rows.map((r) =>
    present(
      { ...r.notice, createdByName: r.createdByName, withdrawnByName: r.withdrawnByName },
      now,
    ),
  );
}

async function oneNotice(id: string) {
  const [n] = await listNotices(eq(platformNotices.id, id), []);
  if (!n) throw notFound('Notice not found');
  return n;
}

/**
 * Current (showing now), upcoming (starting later) and past (ended or withdrawn, newest first,
 * a page at a time). Current and upcoming are few: they are listed whole.
 */
noticesAdminRouter.get('/', async (req, res) => {
  const page = parse(PaginationSchema, req.query);
  const now = new Date();
  const notWithdrawn = isNull(platformNotices.withdrawnAt);
  const current = and(
    notWithdrawn,
    lte(platformNotices.startsAt, now),
    or(isNull(platformNotices.endsAt), gt(platformNotices.endsAt, now)),
  );
  const upcoming = and(notWithdrawn, gt(platformNotices.startsAt, now));
  const past = or(
    isNotNull(platformNotices.withdrawnAt),
    and(isNotNull(platformNotices.endsAt), lte(platformNotices.endsAt, now)),
  );
  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(platformNotices)
    .where(past);
  const { limit, offset } = toOffset(page);
  res.json({
    current: await listNotices(current, [desc(platformNotices.startsAt)]),
    upcoming: await listNotices(upcoming, [asc(platformNotices.startsAt)]),
    past: paginated(
      await listNotices(
        past,
        [
          desc(sql`coalesce(${platformNotices.withdrawnAt}, ${platformNotices.endsAt})`),
          desc(platformNotices.createdAt),
        ],
        limit,
        offset,
      ),
      count?.total ?? 0,
      page,
    ),
  });
});

/** An optional translation: empty means none (the column is NULL, never ''). */
const Translation = z
  .union([z.string().trim().max(NOTICE_TEXT_MAX), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const When = z.string().datetime({ offset: true });

const NoticeInput = z
  .object({
    kind: z.enum(NOTICE_KINDS),
    /** Defaults to a warning for maintenance and incidents, information otherwise. */
    tone: z.enum(['INFO', 'WARNING']).optional(),
    textSq: z.string().trim().min(1, 'Enter the text in Albanian').max(NOTICE_TEXT_MAX),
    textSr: Translation,
    textEn: Translation,
    /** Defaults to now. */
    startsAt: When.optional(),
    /** Null or left out: shown until it is withdrawn. */
    endsAt: z.union([When, z.null()]).optional(),
    /**
     * Also tell every activated, active director and Ministry account (for maintenance, again an
     * hour before).
     */
    notifyByEmail: z.boolean().optional(),
  })
  .strict();

/**
 * Publishes a notice, audited in the same transaction. With e-mail, every activated, active
 * director and Ministry account is told in the same transaction too, so a notice is never
 * published without the message it promised (or the other way round). A maintenance window that
 * starts within 75 minutes gets no separate reminder: the announcement is it (reminder_sent_at is
 * set now), so nobody gets the same message twice a few minutes apart.
 */
noticesAdminRouter.post('/', async (req, res) => {
  const ctx = requireAuth(req);
  const input = parse(NoticeInput, req.body);
  const now = new Date();
  const startsAt = input.startsAt ? new Date(input.startsAt) : now;
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (endsAt && endsAt <= startsAt) {
    throw badRequest('Validation failed', [
      { path: 'endsAt', message: 'The end must be after the start' },
    ]);
  }
  if (endsAt && endsAt <= now) {
    throw badRequest('Validation failed', [
      { path: 'endsAt', message: 'The end must be in the future' },
    ]);
  }
  const notifyByEmail = input.notifyByEmail ?? false;
  const remindedAtPublish =
    notifyByEmail &&
    input.kind === 'MAINTENANCE' &&
    startsAt.getTime() - now.getTime() <= ANNOUNCEMENT_IS_REMINDER_MS;
  const result = await db.transaction(async (tx) => {
    const [notice] = await tx
      .insert(platformNotices)
      .values({
        kind: input.kind,
        tone: input.tone ?? (input.kind === 'INFO' ? 'INFO' : 'WARNING'),
        textSq: input.textSq,
        textSr: input.textSr,
        textEn: input.textEn,
        startsAt,
        endsAt,
        notifyByEmail,
        reminderSentAt: remindedAtPublish ? now : null,
        createdById: ctx.userId,
      })
      .returning();
    const recipients = notifyByEmail
      ? await tellDirectorsAndMinistry(tx, notice!, 'announcement')
      : 0;
    await audit(
      {
        action: AuditAction.PLATFORM_NOTICE_PUBLISHED,
        actor: ctx,
        resourceType: 'platform_notice',
        resourceId: notice!.id,
        meta: requestMeta(req),
        metadata: {
          kind: notice!.kind,
          tone: notice!.tone,
          startsAt: notice!.startsAt.toISOString(),
          endsAt: notice!.endsAt?.toISOString() ?? null,
          languages: ['sq', ...(notice!.textSr ? ['sr'] : []), ...(notice!.textEn ? ['en'] : [])],
          notifyByEmail,
          recipients,
        },
      },
      tx,
    );
    return { id: notice!.id, recipients };
  });
  res.status(201).json({ ...(await oneNotice(result.id)), recipients: result.recipients });
});

/**
 * Withdraws a notice that is showing or still to come (once), audited in the same transaction.
 * The row is locked first, so a reminder being sent finishes before (and none follows after).
 */
noticesAdminRouter.post('/:id/withdraw', async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${platformNotices} WHERE id = ${id} FOR UPDATE`,
    );
    if (!rows.length) throw notFound('Notice not found');
    const [notice] = await tx.select().from(platformNotices).where(eq(platformNotices.id, id));
    const now = new Date();
    if (notice!.withdrawnAt) throw conflict('This notice was already withdrawn');
    if (notice!.endsAt && notice!.endsAt <= now) throw conflict('This notice has already ended');
    await tx
      .update(platformNotices)
      .set({ withdrawnAt: now, withdrawnById: ctx.userId })
      .where(eq(platformNotices.id, id));
    await audit(
      {
        action: AuditAction.PLATFORM_NOTICE_WITHDRAWN,
        actor: ctx,
        resourceType: 'platform_notice',
        resourceId: id,
        meta: requestMeta(req),
        metadata: { kind: notice!.kind, wasShowing: isCurrent(notice!, now) },
      },
      tx,
    );
  });
  res.json(await oneNotice(id));
});
