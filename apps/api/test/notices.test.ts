import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNotNull, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { auditLogs, emailOutbox, notifications, platformNotices, users } from '../src/db/schema.js';
import { AuditAction } from '../src/modules/audit/audit.service.js';
import { runNoticeReminders } from '../src/modules/platform/notices.service.js';
import { api, bearer, createUser, createWorld, login } from './helpers.js';

/**
 * Notices to every user (round 3, C2): the administrator publishes and withdraws them, everyone –
 * signed in or not – sees the current ones in their language with Albanian as the fallback, and
 * directors and the Ministry can be told by e-mail, with a reminder before a maintenance window.
 *
 * Notices are global and never deleted, so other test files may have left some showing: every
 * assertion looks at this file's own notices (by id or by a tag in the text), and everything this
 * file publishes is withdrawn at the end. Directors and Ministry accounts of other files are told
 * as well; the assertions look at this file's own accounts only.
 */

const tag = `N${randomUUID().slice(0, 6)}`;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let w: Awaited<ReturnType<typeof createWorld>>;
let admin: { id: string; token: string };
type Person = Awaited<ReturnType<typeof createUser>>;
let sqDirector: Person;
let srDirector: Person;
let enMinistry: Person;
let quietDirector: Person;
let disabledDirector: Person;
/** Invited, never activated: no password yet. */
let invitedDirector: Person;

const asAdmin = () => bearer(admin.token);
const publish = (body: Record<string, unknown>, token = admin.token) =>
  api().post('/api/v1/admin/notices').set(bearer(token)).send(body);
const withdraw = (id: string, token = admin.token) =>
  api().post(`/api/v1/admin/notices/${id}/withdraw`).set(bearer(token)).send({});
const info = (opts: { locale?: string; acceptLanguage?: string } = {}) => {
  const r = api()
    .get('/api/v1/platform/info')
    .query(opts.locale ? { locale: opts.locale } : {});
  return opts.acceptLanguage ? r.set('Accept-Language', opts.acceptLanguage) : r;
};
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
/** This file's notices in a /platform/info answer. */
const mine = (notices: { id: string }[], ids: string[]) =>
  notices.filter((n) => ids.includes(n.id));
const notificationsOf = (userId: string) =>
  db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, 'platform_notice')));

/** Makes the database refuse audit rows of one action: the change must be rolled back with it. */
async function withAuditRefused<T>(action: string, fn: () => Promise<T>) {
  await db.execute(
    sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_audit_notices() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = '${action}' THEN RAISE EXCEPTION 'audit refused (test)'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`),
  );
  await db.execute(
    sql.raw(`CREATE TRIGGER test_refuse_audit_notices BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION test_refuse_audit_notices()`),
  );
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw('DROP TRIGGER IF EXISTS test_refuse_audit_notices ON audit_logs'));
    await db.execute(sql.raw('DROP FUNCTION IF EXISTS test_refuse_audit_notices()'));
  }
}

beforeAll(async () => {
  w = await createWorld();
  const a = await createUser('ADMIN');
  admin = { id: a.id, token: await login(a.email) };
  sqDirector = await createUser('DIRECTOR', w.facility.id, { locale: 'sq' });
  srDirector = await createUser('DIRECTOR', w.otherFacility.id, { locale: 'sr' });
  enMinistry = await createUser('MINISTRY', null, { locale: 'en' });
  quietDirector = await createUser('DIRECTOR', w.facility.id, { emailNotifications: 'OFF' });
  disabledDirector = await createUser('DIRECTOR', w.facility.id, { isActive: false });
  invitedDirector = await createUser('DIRECTOR', w.facility.id, { passwordHash: null });
});

afterAll(async () => {
  // Nothing this file published keeps showing for the files after it.
  await db
    .update(platformNotices)
    .set({ withdrawnAt: new Date(), withdrawnById: admin.id })
    .where(
      and(like(platformNotices.textSq, `%${tag}%`), sql`${platformNotices.withdrawnAt} IS NULL`),
    );
});

describe('access', () => {
  it('keeps publishing and withdrawing to the platform administrator', async () => {
    const someId = randomUUID();
    for (const token of [w.tokens.ministry, w.tokens.director, w.tokens.doctor, w.tokens.patient]) {
      expect((await api().get('/api/v1/admin/notices').set(bearer(token))).status).toBe(403);
      expect((await publish({ kind: 'INFO', textSq: `${tag} x` }, token)).status).toBe(403);
      expect((await withdraw(someId, token)).status).toBe(403);
    }
    expect((await api().get('/api/v1/admin/notices')).status).toBe(401);
    expect((await api().post('/api/v1/admin/notices').send({})).status).toBe(401);
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(platformNotices)
      .where(eq(platformNotices.textSq, `${tag} x`));
    expect(count!.n).toBe(0);
  });
});

describe('publishing', () => {
  it('needs the Albanian text and a sensible window', async () => {
    const refused = [
      {},
      { kind: 'INFO' },
      { kind: 'INFO', textSq: '   ' },
      { kind: 'INFO', textSq: 'x'.repeat(301) },
      { kind: 'INFO', textSq: `${tag} ok`, textSr: 'y'.repeat(301) },
      { kind: 'NEWS', textSq: `${tag} ok` },
      { kind: 'INFO', textSq: `${tag} ok`, tone: 'LOUD' },
      { kind: 'INFO', textSq: `${tag} ok`, startsAt: 'tomorrow' },
      // Published notices are not settings: nothing else is accepted.
      { kind: 'INFO', textSq: `${tag} ok`, createdById: admin.id },
    ];
    for (const body of refused) expect((await publish(body)).status).toBe(400);

    const backwards = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} ok`,
      startsAt: iso(2 * HOUR),
      endsAt: iso(HOUR),
    });
    expect(backwards.status).toBe(400);
    expect(backwards.body.error.details).toEqual([
      { path: 'endsAt', message: 'The end must be after the start' },
    ]);
    const over = await publish({
      kind: 'INFO',
      textSq: `${tag} ok`,
      startsAt: iso(-2 * HOUR),
      endsAt: iso(-HOUR),
    });
    expect(over.status).toBe(400);
    expect(over.body.error.details).toEqual([
      { path: 'endsAt', message: 'The end must be in the future' },
    ]);
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(platformNotices)
      .where(eq(platformNotices.textSq, `${tag} ok`));
    expect(count!.n).toBe(0);
  });

  it('publishes from now by default, stores missing translations as NULL and audits it', async () => {
    const res = await publish({
      kind: 'INFO',
      textSq: `  ${tag} Sistemi i ri i recetave  `,
      textSr: '',
      textEn: null,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'INFO',
      tone: 'INFO',
      textSq: `${tag} Sistemi i ri i recetave`,
      textSr: null,
      textEn: null,
      endsAt: null,
      notifyByEmail: false,
      reminderSentAt: null,
      createdById: admin.id,
      createdByName: expect.any(String),
      withdrawnAt: null,
      state: 'CURRENT',
      recipients: 0,
    });
    expect(Date.now() - new Date(res.body.startsAt).getTime()).toBeLessThan(MIN);

    const [entry] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.PLATFORM_NOTICE_PUBLISHED),
          eq(auditLogs.resourceId, res.body.id),
        ),
      );
    expect(entry).toMatchObject({
      actorUserId: admin.id,
      actorRole: 'ADMIN',
      resourceType: 'platform_notice',
      metadata: {
        kind: 'INFO',
        tone: 'INFO',
        endsAt: null,
        languages: ['sq'],
        notifyByEmail: false,
        recipients: 0,
      },
    });

    // Maintenance and incidents are warnings unless the administrator says otherwise.
    const maintenance = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} mirëmbajtje`,
      startsAt: iso(3 * DAY),
      endsAt: iso(3 * DAY + HOUR),
    });
    expect(maintenance.body).toMatchObject({ tone: 'WARNING', state: 'UPCOMING' });
    const incident = await publish({ kind: 'INCIDENT', textSq: `${tag} incident`, tone: 'INFO' });
    expect(incident.body).toMatchObject({ tone: 'INFO', state: 'CURRENT' });
  });

  it('publishes nothing when the audit entry cannot be written (one transaction)', async () => {
    const res = await withAuditRefused(AuditAction.PLATFORM_NOTICE_PUBLISHED, () =>
      publish({ kind: 'INCIDENT', textSq: `${tag} not audited`, notifyByEmail: true }),
    );
    expect(res.status).toBe(500);
    const rows = await db
      .select()
      .from(platformNotices)
      .where(eq(platformNotices.textSq, `${tag} not audited`));
    expect(rows).toHaveLength(0);
    // Nor were the directors told of a notice that does not exist.
    expect(
      (await notificationsOf(sqDirector.id)).filter((n) => n.title.includes('not audited')),
    ).toHaveLength(0);
  });

  it('is shown in the administrator’s audit of the platform, named by its text', async () => {
    const res = await publish({ kind: 'INFO', textSq: `${tag} në auditim` });
    const audit = await api()
      .get('/api/v1/admin/audit')
      .query({ category: 'platform', pageSize: 100 })
      .set(asAdmin());
    const row = audit.body.items.find(
      (i: { resourceId: string; action: string }) =>
        i.resourceId === res.body.id && i.action === AuditAction.PLATFORM_NOTICE_PUBLISHED,
    );
    expect(row).toMatchObject({ targetName: `${tag} në auditim`, actorId: admin.id });
  });
});

describe('what everyone sees (GET /platform/info)', () => {
  let ids: Record<'info' | 'incident' | 'soon' | 'later' | 'future' | 'ended', string>;

  beforeAll(async () => {
    const info = await publish({
      kind: 'INFO',
      textSq: `${tag} Informatë`,
      textSr: `${tag} Informacija`,
      textEn: `${tag} Information`,
      endsAt: iso(DAY),
    });
    const incident = await publish({
      kind: 'INCIDENT',
      textSq: `${tag} Laboratori nuk përgjigjet`,
      textEn: `${tag} The laboratory interface is down`,
    });
    const soon = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} Mirëmbajtje të dielën`,
      startsAt: iso(2 * DAY),
      endsAt: iso(2 * DAY + 2 * HOUR),
    });
    const later = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} Mirëmbajtje pas dy javësh`,
      startsAt: iso(8 * DAY),
      endsAt: iso(8 * DAY + HOUR),
    });
    const future = await publish({
      kind: 'INFO',
      textSq: `${tag} Informatë e ardhshme`,
      startsAt: iso(DAY),
    });
    // Ended a minute ago (the API refuses an end in the past, so written directly).
    const [ended] = await db
      .insert(platformNotices)
      .values({
        kind: 'INFO',
        textSq: `${tag} Mbaroi`,
        startsAt: new Date(Date.now() - HOUR),
        endsAt: new Date(Date.now() - MIN),
        createdById: admin.id,
      })
      .returning();
    ids = {
      info: info.body.id,
      incident: incident.body.id,
      soon: soon.body.id,
      later: later.body.id,
      future: future.body.id,
      ended: ended!.id,
    };
  });

  it('shows the current notices and the maintenance of the next 7 days, incident first, to anyone', async () => {
    const res = await info({ locale: 'en' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const shown = mine(res.body.notices, Object.values(ids));
    expect(shown.map((n) => n.id)).toEqual([ids.incident, ids.info, ids.soon]);
    expect(shown[0]).toMatchObject({
      kind: 'INCIDENT',
      tone: 'WARNING',
      text: `${tag} The laboratory interface is down`,
      locale: 'en',
      upcoming: false,
      endsAt: null,
    });
    expect(shown[2]).toMatchObject({ kind: 'MAINTENANCE', upcoming: true });
    // Ministry, directors and staff signed in see the same.
    const signedIn = await info({ locale: 'en' }).set(bearer(w.tokens.nurse));
    expect(mine(signedIn.body.notices, Object.values(ids))).toEqual(shown);
  });

  it('answers in the language asked for, with Albanian where it was not written', async () => {
    const pick = async (opts: Parameters<typeof info>[0]) => {
      const res = await info(opts);
      const byId = new Map(
        (res.body.notices as { id: string; text: string; locale: string }[]).map((n) => [n.id, n]),
      );
      return {
        info: byId.get(ids.info),
        incident: byId.get(ids.incident),
        vary: res.headers.vary,
      };
    };
    const sr = await pick({ locale: 'sr' });
    expect(sr.info).toMatchObject({ text: `${tag} Informacija`, locale: 'sr' });
    expect(sr.incident).toMatchObject({ text: `${tag} Laboratori nuk përgjigjet`, locale: 'sq' });
    // The browser's language when the page does not say.
    const header = await pick({ acceptLanguage: 'sr-Latn-RS,sr;q=0.9,en;q=0.5' });
    expect(header.info).toMatchObject({ locale: 'sr' });
    expect(header.vary).toMatch(/Accept-Language/i);
    const english = await pick({ acceptLanguage: 'en-GB' });
    expect(english.info).toMatchObject({ text: `${tag} Information`, locale: 'en' });
    // Albanian when nothing (or nothing known) is asked for.
    for (const opts of [{}, { acceptLanguage: 'de-DE' }, { locale: 'de' }]) {
      expect((await pick(opts)).info).toMatchObject({ text: `${tag} Informatë`, locale: 'sq' });
    }
    // ?locale= wins over the browser's language: the app's language can differ from it.
    expect((await pick({ locale: 'en', acceptLanguage: 'sr' })).info).toMatchObject({
      locale: 'en',
    });
  });

  it('keeps the first current notice in the shape of earlier versions', async () => {
    const res = await info();
    expect(res.body.notice).toMatchObject({
      text: expect.any(String),
      tone: expect.stringMatching(/^(INFO|WARNING)$/),
    });
    expect(res.body.notices.find((n: { upcoming: boolean }) => !n.upcoming).text).toBe(
      res.body.notice.text,
    );
  });

  it('lists current, upcoming and past notices for the administrator', async () => {
    const res = await api().get('/api/v1/admin/notices').set(asAdmin()).query({ pageSize: 100 });
    expect(res.status).toBe(200);
    const idsOf = (list: { id: string }[]) => list.map((n) => n.id);
    expect(idsOf(res.body.current)).toEqual(expect.arrayContaining([ids.info, ids.incident]));
    expect(idsOf(res.body.upcoming)).toEqual(
      expect.arrayContaining([ids.soon, ids.later, ids.future]),
    );
    expect(idsOf(res.body.past.items)).toContain(ids.ended);
    expect(res.body.past).toMatchObject({ page: 1, pageSize: 100, total: expect.any(Number) });
    const upcoming = mine(res.body.upcoming, [ids.soon, ids.later, ids.future]) as {
      id: string;
      state: string;
    }[];
    expect(upcoming.map((n) => n.id)).toEqual([ids.future, ids.soon, ids.later]);
    expect(upcoming.every((n) => n.state === 'UPCOMING')).toBe(true);
    expect(res.body.past.items.find((n: { id: string }) => n.id === ids.ended).state).toBe('PAST');
    for (const list of [res.body.current, res.body.upcoming]) {
      expect(idsOf(list)).not.toContain(ids.ended);
    }
  });

  it('withdraws a notice once, audited, and it disappears at once', async () => {
    const res = await withdraw(ids.info);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      state: 'WITHDRAWN',
      withdrawnById: admin.id,
      withdrawnByName: expect.any(String),
    });
    expect(mine((await info()).body.notices, [ids.info])).toHaveLength(0);
    const [entry] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, AuditAction.PLATFORM_NOTICE_WITHDRAWN),
          eq(auditLogs.resourceId, ids.info),
        ),
      );
    expect(entry).toMatchObject({
      actorUserId: admin.id,
      metadata: { kind: 'INFO', wasShowing: true },
    });
    const list = await api().get('/api/v1/admin/notices').set(asAdmin()).query({ pageSize: 100 });
    expect(list.body.past.items.map((n: { id: string }) => n.id)).toContain(ids.info);

    // An upcoming one can be withdrawn too; twice, an ended one or an unknown one cannot.
    expect((await withdraw(ids.later)).status).toBe(200);
    const again = await withdraw(ids.info);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('This notice was already withdrawn');
    const ended = await withdraw(ids.ended);
    expect(ended.status).toBe(409);
    expect(ended.body.error.message).toBe('This notice has already ended');
    expect((await withdraw(randomUUID())).status).toBe(404);
    expect((await withdraw('not-an-id')).status).toBe(400);
  });

  it('withdraws nothing when the audit entry cannot be written (one transaction)', async () => {
    const res = await withAuditRefused(AuditAction.PLATFORM_NOTICE_WITHDRAWN, () =>
      withdraw(ids.incident),
    );
    expect(res.status).toBe(500);
    const [row] = await db
      .select()
      .from(platformNotices)
      .where(eq(platformNotices.id, ids.incident));
    expect(row!.withdrawnAt).toBeNull();
    expect(mine((await info()).body.notices, [ids.incident])).toHaveLength(1);
  });

  it('never stands in the way of signing in or working (H74)', async () => {
    // An incident is showing (above): sign-in and the record still work.
    const token = await login(w.users.doctor.email);
    expect((await api().get('/api/v1/auth/me').set(bearer(token))).status).toBe(200);
    expect(
      (await api().get(`/api/v1/patients/${w.patient.id}`).set(bearer(w.tokens.doctor))).status,
    ).toBe(200);
  });
});

describe('telling directors and the Ministry by e-mail', () => {
  it('sends one important notification to every activated, active director and Ministry account, in their language', async () => {
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} Pacient nuk do të jetë në dispozicion.`,
      textSr: `${tag} Pacient neće biti dostupan.`,
      startsAt: iso(3 * DAY),
      endsAt: iso(3 * DAY + 2 * HOUR),
      notifyByEmail: true,
    });
    expect(res.status).toBe(201);
    const [expected] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(users)
      .where(
        and(
          inArray(users.role, ['DIRECTOR', 'MINISTRY']),
          eq(users.isActive, true),
          isNotNull(users.passwordHash),
        ),
      );
    expect(res.body.recipients).toBe(expected!.n);

    const [sqNote] = await notificationsOf(sqDirector.id);
    expect(sqNote!.title).toMatch(
      new RegExp(`^Mirëmbajtje e planifikuar nga .+ deri më .+: ${tag} Pacient nuk`),
    );
    // The e-mail adds its own full stop.
    expect(sqNote!.title.endsWith('.')).toBe(false);
    expect(sqNote!.body).toBe(
      `${tag} Pacient nuk do të jetë në dispozicion. Gjatë mirëmbajtjes ndiqni procedurat e ndërprerjes së institucionit tuaj.`,
    );
    // Directors' copy of a maintenance notice opens the downtime kit; the Ministry's opens nothing.
    expect(sqNote!.link).toBe('/downtime');
    const [srNote] = await notificationsOf(srDirector.id);
    expect(srNote!.title).toMatch(/^Planirano održavanje od .+ do .+: N.+ neće biti/);
    // No English text: the English-speaking official reads the Albanian one.
    const [enNote] = await notificationsOf(enMinistry.id);
    expect(enNote!.title).toMatch(
      new RegExp(`^Planned maintenance from .+ to .+: ${tag} Pacient nuk`),
    );
    expect(enNote!.link).toBeNull();

    // Important: e-mailed to those who want important notifications; in the app for everyone.
    const mails = await db
      .select()
      .from(emailOutbox)
      .where(
        and(
          inArray(emailOutbox.userId, [sqDirector.id, quietDirector.id]),
          eq(emailOutbox.template, 'notification'),
        ),
      );
    expect(mails.map((m) => m.userId)).toEqual([sqDirector.id]);
    expect(await notificationsOf(quietDirector.id)).toHaveLength(1);
    // An invitation not taken up yet is not an account anyone reads: like the operator's own
    // notifications, only activated accounts are told.
    for (const u of [disabledDirector, invitedDirector, w.users.doctor, w.users.nurse]) {
      expect(await notificationsOf(u.id)).toHaveLength(0);
    }
    expect(await notificationsOf(admin.id)).toHaveLength(0);
  });

  it('fits a long text into the title with "…" and keeps it whole in the body', async () => {
    const long = `${tag} ${'Sistemi do të përditësohet. '.repeat(10)}`.slice(0, 300);
    const res = await publish({ kind: 'INCIDENT', textSq: long, notifyByEmail: true });
    expect(res.status).toBe(201);
    const note = (await notificationsOf(sqDirector.id)).find((n) => n.body === long.trim());
    expect(note).toBeDefined();
    expect(note!.title.length).toBeLessThanOrEqual(200);
    expect(note!.title).toMatch(/^Ndërprerje e shërbimit: N.+…$/);
  });

  it('tells nobody when the administrator does not ask for it', async () => {
    const before = (await notificationsOf(sqDirector.id)).length;
    const res = await publish({ kind: 'INFO', textSq: `${tag} vetëm në faqe` });
    expect(res.body.recipients).toBe(0);
    expect(await notificationsOf(sqDirector.id)).toHaveLength(before);
  });
});

describe('the reminder an hour before a maintenance window', () => {
  const remindersOf = async (userId: string, text: string) =>
    (await notificationsOf(userId)).filter(
      (n) => n.title.startsWith('Kujtesë') && n.title.includes(text),
    );

  it('goes out once, within the hour before the start, to the same people', async () => {
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} kujtesa`,
      startsAt: iso(2 * HOUR),
      endsAt: iso(3 * HOUR),
      notifyByEmail: true,
    });
    expect(res.body.reminderSentAt).toBeNull();
    // More than an hour before: nothing yet.
    await runNoticeReminders(new Date());
    expect(await remindersOf(sqDirector.id, `${tag} kujtesa`)).toHaveLength(0);

    const inTheHour = new Date(Date.now() + HOUR + 5 * MIN);
    const run = await runNoticeReminders(inTheHour);
    expect(run.reminders).toBeGreaterThanOrEqual(1);
    expect(run.recipients).toBeGreaterThanOrEqual(1);
    const [reminder] = await remindersOf(sqDirector.id, `${tag} kujtesa`);
    expect(reminder!.title).toMatch(/^Kujtesë: mirëmbajtje nga .+ deri më .+: N/);
    expect(await remindersOf(srDirector.id, `${tag} kujtesa`)).toHaveLength(0);
    expect(
      (await notificationsOf(srDirector.id)).filter(
        (n) => n.title.startsWith('Podsetnik') && n.title.includes(`${tag} kujtesa`),
      ),
    ).toHaveLength(1);
    for (const u of [disabledDirector, invitedDirector, w.users.doctor]) {
      expect(await notificationsOf(u.id)).toHaveLength(0);
    }
    const [row] = await db
      .select()
      .from(platformNotices)
      .where(eq(platformNotices.id, res.body.id));
    expect(row!.reminderSentAt).toEqual(inTheHour);

    // Once only.
    await runNoticeReminders(new Date(inTheHour.getTime() + 10 * MIN));
    expect(await remindersOf(sqDirector.id, `${tag} kujtesa`)).toHaveLength(1);
  });

  it('is not sent for a withdrawn window or one without e-mail, even within the hour before', async () => {
    const withdrawn = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} e tërhequr`,
      startsAt: iso(2 * HOUR),
      notifyByEmail: true,
    });
    await withdraw(withdrawn.body.id);
    const silent = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} pa e-mail`,
      startsAt: iso(2 * HOUR),
    });
    // Inside the hour before both starts: only the withdrawal and the missing e-mail stop it.
    await runNoticeReminders(new Date(Date.now() + HOUR + 5 * MIN));
    for (const text of ['e tërhequr', 'pa e-mail']) {
      expect(await remindersOf(sqDirector.id, `${tag} ${text}`)).toHaveLength(0);
    }
    const rows = await db
      .select()
      .from(platformNotices)
      .where(inArray(platformNotices.id, [withdrawn.body.id, silent.body.id]));
    expect(rows.every((r) => r.reminderSentAt === null)).toBe(true);
  });

  it('is not sent for a window that has started: it would come too late', async () => {
    const started = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} ka filluar`,
      startsAt: iso(2 * HOUR),
      endsAt: iso(4 * HOUR),
      notifyByEmail: true,
    });
    await runNoticeReminders(new Date(Date.now() + 2 * HOUR + 5 * MIN));
    expect(await remindersOf(sqDirector.id, `${tag} ka filluar`)).toHaveLength(0);
    const [row] = await db
      .select()
      .from(platformNotices)
      .where(eq(platformNotices.id, started.body.id));
    expect(row!.reminderSentAt).toBeNull();
  });

  it('goes out once when several API instances run the reminders at the same moment', async () => {
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} paralel`,
      startsAt: iso(2 * HOUR),
      notifyByEmail: true,
    });
    const at = new Date(Date.now() + HOUR + 5 * MIN);
    await Promise.all([runNoticeReminders(at), runNoticeReminders(at), runNoticeReminders(at)]);
    expect(await remindersOf(sqDirector.id, `${tag} paralel`)).toHaveLength(1);
    expect(
      (await notificationsOf(srDirector.id)).filter(
        (n) => n.title.startsWith('Podsetnik') && n.title.includes(`${tag} paralel`),
      ),
    ).toHaveLength(1);
    const [row] = await db
      .select()
      .from(platformNotices)
      .where(eq(platformNotices.id, res.body.id));
    expect(row!.reminderSentAt).toEqual(at);
  });

  it('is not sent while a withdrawal holds the window, nor after it', async () => {
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} tërhiqet tani`,
      startsAt: iso(2 * HOUR),
      notifyByEmail: true,
    });
    const at = new Date(Date.now() + HOUR + 5 * MIN);
    // A withdrawal under way holds the row as POST /withdraw does: a reminder run meanwhile
    // passes it by without waiting, and once it is withdrawn there is nothing left to send.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM ${platformNotices} WHERE id = ${res.body.id} FOR UPDATE`);
      await tx
        .update(platformNotices)
        .set({ withdrawnAt: new Date(), withdrawnById: admin.id })
        .where(eq(platformNotices.id, res.body.id));
      await runNoticeReminders(at);
      expect(await remindersOf(sqDirector.id, `${tag} tërhiqet tani`)).toHaveLength(0);
    });
    await runNoticeReminders(at);
    expect(await remindersOf(sqDirector.id, `${tag} tërhiqet tani`)).toHaveLength(0);
  });

  it('sends at most one reminder when a withdrawal races it, and none after the withdrawal', async () => {
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} gara`,
      startsAt: iso(2 * HOUR),
      notifyByEmail: true,
    });
    const at = new Date(Date.now() + HOUR + 5 * MIN);
    const [withdrawal] = await Promise.all([withdraw(res.body.id), runNoticeReminders(at)]);
    expect(withdrawal.status).toBe(200);
    const raced = (await remindersOf(sqDirector.id, `${tag} gara`)).length;
    expect(raced).toBeLessThanOrEqual(1);
    await runNoticeReminders(new Date(at.getTime() + MIN));
    expect(await remindersOf(sqDirector.id, `${tag} gara`)).toHaveLength(raced);
  });

  it('is the announcement itself for a window that starts within the hour', async () => {
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} së shpejti`,
      startsAt: iso(30 * MIN),
      endsAt: iso(90 * MIN),
      notifyByEmail: true,
    });
    expect(res.body.reminderSentAt).not.toBeNull();
    await runNoticeReminders(new Date(Date.now() + 5 * MIN));
    expect(await remindersOf(sqDirector.id, `${tag} së shpejti`)).toHaveLength(0);
    const announcements = (await notificationsOf(sqDirector.id)).filter((n) =>
      n.title.includes(`${tag} së shpejti`),
    );
    expect(announcements).toHaveLength(1);
  });

  it('is the announcement itself for a window published just over an hour ahead', async () => {
    // A reminder a few minutes after the announcement would only repeat it: up to 75 minutes
    // before the start, the announcement counts as the reminder.
    const res = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} pas 65 minutash`,
      startsAt: iso(65 * MIN),
      endsAt: iso(125 * MIN),
      notifyByEmail: true,
    });
    expect(res.body.reminderSentAt).not.toBeNull();
    await runNoticeReminders(new Date(Date.now() + 6 * MIN));
    expect(await remindersOf(sqDirector.id, `${tag} pas 65 minutash`)).toHaveLength(0);
    expect(
      (await notificationsOf(sqDirector.id)).filter((n) =>
        n.title.includes(`${tag} pas 65 minutash`),
      ),
    ).toHaveLength(1);

    // Further ahead, the reminder still follows, a quarter of an hour or more after it.
    const later = await publish({
      kind: 'MAINTENANCE',
      textSq: `${tag} pas 80 minutash`,
      startsAt: iso(80 * MIN),
      notifyByEmail: true,
    });
    expect(later.body.reminderSentAt).toBeNull();
    await runNoticeReminders(new Date(Date.now() + 25 * MIN));
    expect(await remindersOf(sqDirector.id, `${tag} pas 80 minutash`)).toHaveLength(1);
  });

  it('reports counts only', async () => {
    const run = await runNoticeReminders(new Date());
    expect(Object.values(run).every((v) => typeof v === 'number')).toBe(true);
  });
});

describe('the operator settings no longer hold a notice', () => {
  it('does not show or accept the single notice of earlier versions', async () => {
    const page = await api().get('/api/v1/admin/settings').set(asAdmin());
    expect(page.status).toBe(200);
    for (const key of ['noticeText', 'noticeTone', 'noticeUntil']) {
      expect(page.body).not.toHaveProperty(key);
    }
    const res = await api()
      .put('/api/v1/admin/settings')
      .set(asAdmin())
      .send({ noticeText: `${tag} old page` });
    expect(res.status).toBe(400);
  });
});
