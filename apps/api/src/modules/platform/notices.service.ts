import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { isTest } from '../../config/env.js';
import { db, type Executor } from '../../db/client.js';
import { platformNotices, users } from '../../db/schema.js';
import { toLocale, tr, type Locale, type TrVars } from '../../i18n/index.js';
import { logger } from '../../lib/logger.js';
import { recordRun, registerWorker } from '../../lib/worker-runs.js';
import { notifyUsers } from '../notifications/notifications.service.js';

/**
 * Notices and maintenance windows: which notices are active for a reader, and the reminder an
 * hour before a maintenance window starts – an important notification, translated for each
 * activated, active DIRECTOR and MINISTRY user, sent once (reminder_sent_at) when the notice asks
 * for e-mail. The
 * worker records its runs as 'notice-reminders' (recordRun). Round 3, builder C2.
 *
 * A notice is information, never a lock: nothing here stops anyone from signing in or working
 * (H74). During an announced maintenance window facilities follow their downtime checklist
 * (docs/DOWNTIME.md).
 */

export type NoticeRow = typeof platformNotices.$inferSelect;
export type NoticeKind = NoticeRow['kind'];
export const NOTICE_KINDS = [
  'INFO',
  'MAINTENANCE',
  'INCIDENT',
] as const satisfies readonly NoticeKind[];
export const NOTICE_TEXT_MAX = 300;

/** How far ahead an upcoming maintenance window is shown to every user. */
export const UPCOMING_MAINTENANCE_DAYS = 7;
/** How long before a maintenance window starts the reminder goes out. */
export const REMINDER_BEFORE_MS = 60 * 60_000;
/**
 * A maintenance window announced at most this long before its start gets no separate reminder:
 * the announcement is it. The quarter of an hour beyond the reminder's hour keeps a window
 * published, say, 65 minutes ahead from sending the announcement and then the reminder minutes
 * apart – the same important e-mail and SMS twice to every director.
 */
export const ANNOUNCEMENT_IS_REMINDER_MS = REMINDER_BEFORE_MS + 15 * 60_000;
const DAY_MS = 86_400_000;
/** The longest notification title (notifications.title). */
const TITLE_MAX = 200;

/**
 * The text of a notice in a language: Albanian is always there, a missing Serbian or English text
 * falls back to it. Returns the language the text is in, so a page can mark it (lang attribute).
 */
export function noticeText(n: NoticeRow, locale: Locale): { text: string; locale: Locale } {
  const text = locale === 'sr' ? n.textSr : locale === 'en' ? n.textEn : n.textSq;
  return text ? { text, locale } : { text: n.textSq, locale: 'sq' };
}

/** Shown first: an incident, then a maintenance window under way, then information. */
const KIND_ORDER: Record<NoticeKind, number> = { INCIDENT: 0, MAINTENANCE: 1, INFO: 2 };

export interface PublicNotice {
  id: string;
  kind: NoticeKind;
  tone: 'INFO' | 'WARNING';
  text: string;
  /** The language of `text` (Albanian when the requested one was not written). */
  locale: Locale;
  startsAt: Date;
  endsAt: Date | null;
  /** A maintenance window that has not started yet (shown up to 7 days ahead). */
  upcoming: boolean;
}

/** Whether a notice is showing now: published, started, not ended and not withdrawn. */
export const isCurrent = (n: NoticeRow, now: Date) =>
  !n.withdrawnAt && n.startsAt <= now && (!n.endsAt || n.endsAt > now);

/**
 * What every user is shown now, in their language: the notices under way (incident first) and
 * the maintenance windows of the next 7 days. Public: also the sign-in and public pages.
 */
export async function publicNotices(
  locale: Locale,
  now = new Date(),
  executor: Executor = db,
): Promise<PublicNotice[]> {
  const horizon = new Date(now.getTime() + UPCOMING_MAINTENANCE_DAYS * DAY_MS);
  const rows = await executor
    .select()
    .from(platformNotices)
    .where(
      and(
        isNull(platformNotices.withdrawnAt),
        or(
          and(
            lte(platformNotices.startsAt, now),
            or(isNull(platformNotices.endsAt), gt(platformNotices.endsAt, now)),
          ),
          and(
            eq(platformNotices.kind, 'MAINTENANCE'),
            gt(platformNotices.startsAt, now),
            lte(platformNotices.startsAt, horizon),
          ),
        ),
      ),
    )
    .orderBy(asc(platformNotices.startsAt), asc(platformNotices.createdAt));
  return rows
    .map((n) => ({
      id: n.id,
      kind: n.kind,
      tone: n.tone === 'WARNING' ? ('WARNING' as const) : ('INFO' as const),
      ...noticeText(n, locale),
      startsAt: n.startsAt,
      endsAt: n.endsAt,
      upcoming: n.startsAt > now,
    }))
    .sort(
      (a, b) =>
        Number(a.upcoming) - Number(b.upcoming) ||
        (a.upcoming ? 0 : KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) ||
        a.startsAt.getTime() - b.startsAt.getTime(),
    );
}

/* ------------------------------------------------------------------ e-mail ------------------- */

/**
 * Who hears of a notice by e-mail: every active director and Ministry account that has been
 * activated (a password set). An invitation not taken up yet is nobody's inbox to fill – like the
 * operator's own notifications (notifyOperator).
 */
async function recipients(executor: Executor) {
  return executor
    .select({ id: users.id, role: users.role, locale: users.locale })
    .from(users)
    .where(
      and(
        inArray(users.role, ['DIRECTOR', 'MINISTRY']),
        eq(users.isActive, true),
        isNotNull(users.passwordHash),
      ),
    );
}

/**
 * Titles name the notice's text as {summary} (shortened to fit); the body has it whole. The
 * e-mail's subject already starts with "Pacient:".
 */
const ANNOUNCEMENT_TITLE: Record<NoticeKind, { open: string; window: string }> = {
  INFO: {
    open: 'Notice from the operator: {summary}',
    window: 'Notice from the operator: {summary}',
  },
  INCIDENT: {
    open: 'Service disruption: {summary}',
    window: 'Service disruption: {summary}',
  },
  MAINTENANCE: {
    open: 'Planned maintenance from {start}: {summary}',
    window: 'Planned maintenance from {start} to {end}: {summary}',
  },
};
const REMINDER_TITLE = {
  open: 'Reminder: maintenance from {start}: {summary}',
  window: 'Reminder: maintenance from {start} to {end}: {summary}',
};
const MAINTENANCE_BODY =
  '{text} During the maintenance window, follow your facility’s downtime procedures.';

/**
 * The notice's text as the title shows it: the e-mail carries only the title, so the text must be
 * in it, shortened with "…" where the title would be longer than a notification title may be. A
 * full stop at the end is left out: the e-mail adds its own.
 */
function summaryFor(locale: Locale, template: string, text: string, vars: TrVars) {
  const summary = text.replace(/\.+$/, '');
  const full = tr(locale, template, { ...vars, summary });
  if (full.length <= TITLE_MAX) return summary;
  const keep = Math.max(0, summary.length - (full.length - TITLE_MAX) - 1);
  return `${summary.slice(0, keep).trimEnd()}…`;
}

/**
 * Tells every activated, active director and Ministry account of a notice – an important notification
 * (in the app, by e-mail and, for those who asked for it, by SMS), in each recipient's language
 * with the notice's text in that language (Albanian when it was not written). Directors' copy of
 * a maintenance notice links to the downtime kit. Runs in the caller's transaction; returns how
 * many accounts were told.
 */
export async function tellDirectorsAndMinistry(
  executor: Executor,
  n: NoticeRow,
  stage: 'announcement' | 'reminder',
): Promise<number> {
  const people = await recipients(executor);
  const groups = new Map<string, { locale: Locale; role: string; ids: string[] }>();
  for (const p of people) {
    const locale = toLocale(p.locale);
    const key = `${locale}:${p.role}`;
    const group = groups.get(key) ?? { locale, role: p.role, ids: [] };
    group.ids.push(p.id);
    groups.set(key, group);
  }
  const titles = stage === 'reminder' ? REMINDER_TITLE : ANNOUNCEMENT_TITLE[n.kind];
  const title = n.endsAt ? titles.window : titles.open;
  for (const g of groups.values()) {
    const { text } = noticeText(n, g.locale);
    const dates = { start: n.startsAt, end: n.endsAt };
    await notifyUsers(
      g.ids,
      {
        type: 'platform_notice',
        title,
        body: n.kind === 'MAINTENANCE' ? MAINTENANCE_BODY : '{text}',
        vars: { ...dates, text, summary: summaryFor(g.locale, title, text, dates) },
        link: n.kind === 'MAINTENANCE' && g.role === 'DIRECTOR' ? '/downtime' : undefined,
        important: true,
      },
      executor,
    );
  }
  return people.length;
}

/* ------------------------------------------------------------------ reminders ---------------- */

/**
 * Sends the reminder of every maintenance window that starts within the next hour and asked for
 * e-mail, once: each notice is claimed in its own transaction (FOR UPDATE SKIP LOCKED, so two API
 * instances never send it twice, and a withdrawal waits for it) and reminder_sent_at is set with
 * the notifications. A window that has already started gets no reminder: it would come too late.
 */
export async function runNoticeReminders(now = new Date()) {
  const soon = new Date(now.getTime() + REMINDER_BEFORE_MS);
  let reminders = 0;
  let recipientsTold = 0;
  for (;;) {
    const sent = await db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        SELECT id FROM ${platformNotices}
         WHERE kind = 'MAINTENANCE' AND notify_by_email AND reminder_sent_at IS NULL
           AND withdrawn_at IS NULL AND starts_at > ${now} AND starts_at <= ${soon}
         ORDER BY starts_at
         LIMIT 1
           FOR UPDATE SKIP LOCKED`);
      const id = rows[0]?.id;
      if (!id) return null;
      const [notice] = await tx.select().from(platformNotices).where(eq(platformNotices.id, id));
      const told = await tellDirectorsAndMinistry(tx, notice!, 'reminder');
      await tx
        .update(platformNotices)
        .set({ reminderSentAt: now })
        .where(eq(platformNotices.id, id));
      return told;
    });
    if (sent === null) break;
    reminders++;
    recipientsTold += sent;
  }
  return { reminders, recipients: recipientsTold };
}

const INTERVAL_MS = 60_000;
let timer: ReturnType<typeof setInterval> | undefined;

function runSafely() {
  void recordRun('notice-reminders', () => runNoticeReminders()).then(
    (r) => r && r.reminders > 0 && logger.info(r, 'Maintenance reminders sent'),
  );
}

/** Every minute, so a reminder goes out within a minute of the hour before. Not in tests. */
export function startNoticeRemindersWorker(): void {
  if (isTest || timer) return;
  registerWorker('notice-reminders', INTERVAL_MS);
  timer = setInterval(runSafely, INTERVAL_MS);
  timer.unref();
}

export function stopNoticeRemindersWorker(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
