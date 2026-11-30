import { createHash, randomBytes } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { db, type Executor } from '../../db/client.js';
import {
  auditLogs,
  facilities,
  facilityOffboardings,
  integrationClients,
  refreshTokens,
  users,
} from '../../db/schema.js';
import { tr, type Locale } from '../../i18n/index.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { parse, requestMeta, requireAuth, type AuthContext } from '../../lib/http.js';
import { hashToken } from '../../lib/tokens.js';
import { logger } from '../../lib/logger.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { requireRecentAuth } from '../../middleware/recent-auth.js';
import { audit, AuditAction } from '../audit/audit.service.js';
import { assertNoPatientData } from '../requests/requests.service.js';
import { closePendingChangeRequests } from '../subscriptions/change-requests.js';
import { cancelSubscription } from '../subscriptions/changes.js';
import { endSubscription } from '../subscriptions/subscriptions.service.js';
import {
  closeBlockers,
  DIRECTOR_PAGE,
  DOWNLOAD_LINK_HOURS,
  endPlan,
  exportedPatients,
  exportFileExists,
  forAdmin,
  forDirector,
  forgetExportPatients,
  kickExports,
  lockSubscriptionOf,
  notifyFacilityDirectors,
  notifyMinistry,
  notifyOperator,
  offboardingsFrom,
  OPEN_STATUSES,
  openExport,
  openWork,
  removeExportFilesLater,
  replanForMovedDate,
  SCHEDULED_STATUSES,
  serviceEndOf,
  shownDate,
  todayInKosovo,
  validateRecipient,
  type Offboarding,
} from './offboarding.service.js';

/**
 * Ending a customer (facility_offboardings). It is about the facility's staff accounts and its
 * contract, never about health data: a facility leaving never removes a patient's record from the
 * national record, from other facilities that treat the patient, or from the patient's portal.
 * Nothing here restricts sign-in or clinical work before closing (H74); every step is audited in
 * the same transaction (H76), as an action on the facility (resource 'facility'). Round 3, C4.
 *
 * `offboardingRouter` is mounted on /offboarding. Its single-use download comes first and is
 * authorised by its link alone (a browser cannot add the bearer token to a download); everything
 * else is for an authenticated DIRECTOR of the own facility:
 *   GET  /offboarding – the facility's offboarding (and earlier ones), and work still open;
 *   POST /offboarding – request the end of the service (reason, wished end date);
 *   POST /offboarding/:id/withdraw – while the operator has not scheduled it yet;
 *   POST /offboarding/:id/export – the facility's age public key; starts the encrypted export;
 *   POST /offboarding/:id/download-link – a single-use link, valid 72 hours (only its hash is
 *        stored); GET /offboarding/download/:token – the file, once per link;
 *   POST /offboarding/:id/confirm – "We have our data, close our accounts".
 *
 * `offboardingAdminRouter` is mounted on /admin (authenticated, ADMIN only): the list, one
 * facility's offboarding, scheduling with the agreed end date, withdrawing it when the facility
 * stays, closing. The administrator sees the export's status, size and hash only – never its
 * file, its key or a link.
 */
export const offboardingRouter = Router();
export const offboardingAdminRouter = Router();

const IdParam = z.object({ id: z.string().uuid() });
const FacilityParam = z.object({ facilityId: z.string().uuid() });
const IsoDate = z.iso.date();

export const ALREADY_OPEN = 'Your facility has already asked to end the service.';
const NOT_OPEN = 'This request to end the service is closed or withdrawn.';
const NOT_SCHEDULED =
  'The operator has not scheduled the end of the service yet: the export and the confirmation are possible once it has.';
const EXPORT_RUNNING = 'The export is being prepared. Wait until it is ready.';
const NO_EXPORT = 'There is no export to download. Start one first.';
const LINK_INVALID =
  'This download link is not valid: it was used, it expired or it never existed.';
const EXPORT_GONE = 'The export is no longer on the server. Start a new one.';
const WISHED_IN_PAST = 'The wished end date cannot be in the past.';
export const WITHDRAW_SCHEDULED =
  'The end of the service is scheduled with the date agreed in your contract. If your facility wants to stay, contact the operator.';

/** A text of the facility's own words: no personal number of a patient (as in requests). */
const Text = (max: number) => z.string().trim().min(3).max(max);

async function lockOffboarding(tx: Executor, id: string, facilityId?: string) {
  const [o] = await tx
    .select()
    .from(facilityOffboardings)
    .where(
      and(
        eq(facilityOffboardings.id, id),
        facilityId ? eq(facilityOffboardings.facilityId, facilityId) : undefined,
      ),
    )
    .for('update');
  if (!o) throw notFound('Request to end the service not found');
  return o;
}

/** One audit entry of an offboarding step, on the facility, in the caller's transaction. */
const auditStep = (
  tx: Executor,
  action: (typeof AuditAction)[keyof typeof AuditAction],
  ctx: Pick<AuthContext, 'userId' | 'role' | 'facilityId'>,
  req: Request,
  o: Pick<Offboarding, 'id' | 'facilityId'>,
  metadata: Record<string, unknown> = {},
) =>
  audit(
    {
      action,
      actor: ctx,
      resourceType: 'facility',
      resourceId: o.facilityId,
      meta: requestMeta(req),
      metadata: { offboardingId: o.id, ...metadata },
    },
    tx,
  );

/**
 * Withdraws an open offboarding in the caller's transaction: nothing changes for the facility. An
 * export being prepared is dropped (the job discards what it writes), the export and its list of
 * patients are forgotten and the link stops working. Returns the export file to remove once the
 * transaction is committed.
 */
async function withdrawIn(
  tx: Executor,
  o: Offboarding,
  ctx: Pick<AuthContext, 'userId' | 'role' | 'facilityId'>,
  req: Request,
  metadata: Record<string, unknown>,
) {
  await tx
    .update(facilityOffboardings)
    .set({
      status: 'WITHDRAWN',
      exportStatus: o.exportStatus === 'RUNNING' ? 'NONE' : o.exportStatus,
      exportPath: null,
      downloadTokenHash: null,
      downloadExpiresAt: null,
    })
    .where(eq(facilityOffboardings.id, o.id));
  await forgetExportPatients(tx, o.id);
  await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_WITHDRAWN, ctx, req, o, {
    from: o.status,
    ...metadata,
  });
  return o.exportPath;
}

const facilityName = async (tx: Executor, facilityId: string) =>
  (
    await tx.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, facilityId))
  )[0]?.name ?? '';

/* ------------------------------------------------------------------ the download ------------- */

/**
 * A request path as the request log keeps it: a download link is a credential (only its hash is
 * stored), so its token is left out.
 */
export const withoutLinkToken = (path: string) =>
  path.replace(/\/offboarding\/download\/[^/]*/, '/offboarding/download/:token');

/** The download itself: a POST to the link, authorised by its token alone (never a cookie). */
export const isLinkDownload = (path: string) =>
  /^\/api\/v1\/offboarding\/download\/[^/]+$/.test(path);

/**
 * The director's single-use link: `<director id>.<random>`, of which only the SHA-256 is stored.
 * The director's id in it names who downloads (a link works only for an active director of the
 * facility it was made for); without the random part it is worth nothing.
 */
const LinkParam = z.object({
  token: z.string().regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/),
});

/**
 * The offboarding a link is for, while the link works: 404 when it is used, expired, unknown or
 * its director is no longer an active director of the facility; 410 when the export is gone.
 * `lock` row-locks it for the download's transaction; the link's page only reads.
 */
async function usableLink(executor: Executor, params: unknown, now: Date, lock: boolean) {
  const parsed = LinkParam.safeParse(params);
  if (!parsed.success) throw notFound(LINK_INVALID);
  const token = parsed.data.token;
  const byHash = executor
    .select()
    .from(facilityOffboardings)
    .where(eq(facilityOffboardings.downloadTokenHash, hashToken(token)));
  const [o] = lock ? await byHash.for('update') : await byHash;
  if (
    !o ||
    !o.downloadExpiresAt ||
    o.downloadExpiresAt <= now ||
    !OPEN_STATUSES.includes(o.status)
  ) {
    throw notFound(LINK_INVALID);
  }
  const [director] = await executor
    .select({ id: users.id, role: users.role, facilityId: users.facilityId })
    .from(users)
    .where(
      and(eq(users.id, token.slice(0, 36)), eq(users.isActive, true), eq(users.role, 'DIRECTOR')),
    );
  if (!director || director.facilityId !== o.facilityId) throw notFound(LINK_INVALID);
  if (o.exportStatus !== 'READY' || !o.exportPath) throw new HttpError(410, 'GONE', EXPORT_GONE);
  return { o, director, exportPath: o.exportPath };
}

/*
 * Using a link is an explicit act. Mail and chat scanners, link previews and checkers fetch every
 * link they see (GET or HEAD): opening the link therefore only shows a small page whose button
 * sends a form (POST) to the same address, and only that downloads. A form works across origins
 * as a navigation, from this page or from the director's page in the app, and the browser saves
 * the file as it arrives.
 */

const LOCALES = ['sq', 'sr', 'en'] as const;
const readerLocale = (req: Request) => (req.acceptsLanguages(...LOCALES) || 'sq') as Locale;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PAGE_STYLE =
  'body{margin:0;background:#f5f7f8;color:#14212b;font:16px/1.5 "Segoe UI",Roboto,Arial,sans-serif}main{max-width:34rem;margin:3rem auto;padding:1.5rem;background:#fff;border-radius:8px}h1{font-size:1.35rem;margin:0 0 1rem}button{font:inherit;font-weight:600;color:#fff;background:#0f766e;border:0;border-radius:6px;padding:.65rem 1.1rem;cursor:pointer}button:focus-visible{outline:3px solid #14212b;outline-offset:2px}.muted{color:#55636f;font-size:.9rem}a{color:#0f766e}';
/** Only this page's own style, its form to its own address, nothing else; never in a frame. */
const PAGE_CSP = [
  "default-src 'none'",
  `style-src 'sha256-${createHash('sha256').update(PAGE_STYLE).digest('base64')}'`,
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ');

/**
 * The link's page, in the reader's language: the button while the link works (`expiresAt`),
 * otherwise why it does not and where to make a new one. It never repeats the token: the form
 * sends itself to the address it was opened from.
 */
function sendLinkPage(
  req: Request,
  res: Response,
  status: number,
  page: { expiresAt: Date } | { problem: string },
) {
  const locale = readerLocale(req);
  const text = (s: string, vars?: Record<string, string | Date>) => escapeHtml(tr(locale, s, vars));
  const body =
    'expiresAt' in page
      ? `<p>${text('This link downloads your facility’s export, encrypted to the facility’s own key. It works once: download it on the computer where the facility keeps its export.')}</p>
<form method="post"><button type="submit">${text('Download the export')}</button></form>
<p class="muted">${text('The link works until {date}. After downloading, check that the SHA-256 of the file is the one shown on the End the service page.', { date: page.expiresAt })}</p>`
      : `<p>${text(page.problem)}</p>
<p>${text('A director makes a new download link on the End the service page.')} <a href="${escapeHtml(`${new URL(env.WEB_APP_URL).origin}${DIRECTOR_PAGE}`)}">${text('Open Pacient')}</a></p>`;
  res
    .status(status)
    .set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': PAGE_CSP,
      // The address holds the link: never pass it on, not even to this page's own form.
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
      Vary: 'Accept-Language',
    })
    .send(
      `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${text('Your facility’s export')} – Pacient</title><style>${PAGE_STYLE}</style></head>
<body><main><h1>${text('Your facility’s export')}</h1>
${body}
</main></body>
</html>`,
    );
}

/** A browser's form (it asks for a page) gets the answer as a page; a program gets JSON. */
const wantsPage = (req: Request) => req.accepts(['application/json', 'text/html']) === 'text/html';

/**
 * The link's page: reads whether the link works, and changes nothing. Express runs this handler
 * for HEAD as well, which link checkers send: it answers 405 before reading anything.
 */
offboardingRouter.get('/download/:token', async (req, res) => {
  if (req.method === 'HEAD') {
    res.set('Allow', 'GET, POST').status(405).end();
    return;
  }
  try {
    const link = await usableLink(db, req.params, new Date(), false);
    if (!(await exportFileExists(link.exportPath))) throw new HttpError(410, 'GONE', EXPORT_GONE);
    sendLinkPage(req, res, 200, { expiresAt: link.o.downloadExpiresAt! });
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    sendLinkPage(req, res, err.status, { problem: err.message });
  }
});

/**
 * The export, once per link: the page's button (any body is ignored; the token is the address).
 * Using the link, the facility's export and each patient in it are audited in one transaction:
 * the facility once (facility.offboarding_export_downloaded) and each patient's access log as an
 * export of their record (patient.record.fhir_exported, as the FHIR export). The file is opened in
 * that transaction – a file gone answers 410 and leaves the link – and sent after it; a broken
 * download needs a new link.
 */
offboardingRouter.post('/download/:token', async (req, res) => {
  const now = new Date();
  const opened: FileHandle[] = [];
  let result;
  try {
    result = await db.transaction(async (tx) => {
      const { o, director, exportPath } = await usableLink(tx, req.params, now, true);
      const file = await openExport(exportPath);
      if (!file) throw new HttpError(410, 'GONE', EXPORT_GONE);
      opened.push(file);
      const patientIds = await exportedPatients(tx, o);
      await tx
        .update(facilityOffboardings)
        .set({
          downloadTokenHash: null,
          downloadExpiresAt: null,
          // The 30 days count from the first download.
          downloadedAt: o.downloadedAt ?? now,
        })
        .where(eq(facilityOffboardings.id, o.id));
      const ctx = { userId: director.id, role: director.role, facilityId: director.facilityId };
      await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_EXPORT_DOWNLOADED, ctx, req, o, {
        sizeBytes: o.exportSizeBytes,
        sha256: o.exportSha256,
        patients: patientIds.length,
      });
      const meta = requestMeta(req);
      for (let i = 0; i < patientIds.length; i += 1000) {
        await tx.insert(auditLogs).values(
          patientIds.slice(i, i + 1000).map((patientId) => ({
            action: AuditAction.FHIR_EXPORTED,
            actorUserId: director.id,
            actorRole: director.role,
            actorFacilityId: director.facilityId,
            resourceType: 'patient',
            resourceId: patientId,
            patientId,
            outcome: 'SUCCESS' as const,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: { offboardingId: o.id, source: 'facility_export' },
          })),
        );
      }
      const [facility] = await tx
        .select({ code: facilities.code })
        .from(facilities)
        .where(eq(facilities.id, o.facilityId));
      return { file, size: o.exportSizeBytes, code: facility?.code ?? 'facility' };
    });
  } catch (err) {
    await Promise.all(opened.map((f) => f.close().catch(() => undefined)));
    if (err instanceof HttpError && wantsPage(req)) {
      sendLinkPage(req, res, err.status, { problem: err.message });
      return;
    }
    throw err;
  }
  const safeCode = result.code.replace(/[^A-Za-z0-9_-]/g, '_');
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="pacient-export-${safeCode}-${todayInKosovo(now)}.ndjson.age"`,
    'Cache-Control': 'no-store',
    // The link is the credential: never pass it on as a referrer.
    'Referrer-Policy': 'no-referrer',
    ...(result.size !== null ? { 'Content-Length': String(result.size) } : {}),
  });
  const stream = result.file.createReadStream();
  stream.on('error', (err) => {
    logger.warn({ err: err.name }, 'Offboarding export download interrupted');
    res.destroy();
  });
  stream.pipe(res);
});

/* ------------------------------------------------------------------ directors --------------- */

offboardingRouter.use(authenticate, requireRole('DIRECTOR'));

function ownFacility(req: Request) {
  const ctx = requireAuth(req);
  if (!ctx.facilityId) throw forbidden();
  return { ctx, facilityId: ctx.facilityId };
}

const asDirector = async (id: string) => {
  const [row] = await offboardingsFrom().where(eq(facilityOffboardings.id, id));
  if (!row) throw notFound('Request to end the service not found');
  return forDirector(row);
};

/**
 * The facility's offboarding: the open one (or the latest) with earlier ones, and the work still
 * open at the facility while one is open – counts the directors should see before they confirm.
 */
offboardingRouter.get('/', async (req, res) => {
  const { facilityId } = ownFacility(req);
  const rows = await offboardingsFrom()
    .where(eq(facilityOffboardings.facilityId, facilityId))
    .orderBy(desc(facilityOffboardings.requestedAt))
    .limit(10);
  const now = new Date();
  const items = rows.map((r) => forDirector(r, now));
  const current = items.find((o) => OPEN_STATUSES.includes(o.status)) ?? null;
  res.json({
    current,
    past: items.filter((o) => o !== current),
    openWork: current ? await openWork(facilityId, now) : null,
    linkHours: DOWNLOAD_LINK_HOURS,
  });
});

const RequestInput = z.object({
  reason: Text(1000),
  wishedEndAt: IsoDate.optional(),
});

/** A director asks to end the service. The operator's administrators are told (important). */
offboardingRouter.post('/', async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const input = parse(RequestInput, req.body);
  assertNoPatientData({ reason: input.reason });
  if (input.wishedEndAt && input.wishedEndAt < todayInKosovo()) {
    throw badRequest('Validation failed', [{ path: 'wishedEndAt', message: WISHED_IN_PAST }]);
  }
  const id = await db
    .transaction(async (tx) => {
      const [o] = await tx
        .insert(facilityOffboardings)
        .values({
          facilityId,
          requestedById: ctx.userId,
          reason: input.reason,
          wishedEndAt: input.wishedEndAt ?? null,
        })
        .returning();
      await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_REQUESTED, ctx, req, o!, {
        wishedEndAt: o!.wishedEndAt,
      });
      await notifyOperator(tx, facilityId, {
        title: '{facility} asked to end the service',
        vars: { facility: await facilityName(tx, facilityId) },
      });
      return o!.id;
    })
    .catch((err: unknown) => {
      const e = err as { code?: string; cause?: { code?: string; constraint?: string } };
      if ((e.cause?.code ?? e.code) === '23505') throw conflict(ALREADY_OPEN);
      throw err;
    });
  res.status(201).json(await asDirector(id));
});

const WithdrawInput = z.object({ reason: Text(1000).optional() });

/**
 * The director withdraws the request while the operator has not scheduled it: nothing changes for
 * the facility. Once the end is scheduled it is agreed in the contract, and only the operator
 * withdraws it (POST /admin/offboardings/:id/withdraw, when the facility stays).
 */
offboardingRouter.post('/:id/withdraw', async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const { id } = parse(IdParam, req.params);
  const { reason } = parse(WithdrawInput, req.body ?? {});
  if (reason) assertNoPatientData({ reason });
  const removed = await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id, facilityId);
    if (!OPEN_STATUSES.includes(o.status)) throw conflict(NOT_OPEN);
    if (o.status !== 'REQUESTED') throw conflict(WITHDRAW_SCHEDULED);
    const file = await withdrawIn(tx, o, ctx, req, reason ? { reason } : {});
    await notifyOperator(tx, facilityId, {
      title: '{facility} withdrew its request to end the service',
      vars: { facility: await facilityName(tx, facilityId) },
    });
    return file;
  });
  removeExportFilesLater(removed);
  res.json(await asDirector(id));
});

const ExportInput = z.object({ recipient: z.string().max(5000) });

/**
 * Starts the facility's export, encrypted to the age public key the facility holds the secret key
 * of: once the end of the service is scheduled, and not while one is being prepared. A new export
 * replaces the previous file (and its link). The background job builds it; the directors are told
 * when it is ready. The password is asked again: it is every patient's record of the facility.
 */
offboardingRouter.post('/:id/export', requireRecentAuth(), async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const { id } = parse(IdParam, req.params);
  const recipient = validateRecipient(parse(ExportInput, req.body).recipient);
  const replaced = await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id, facilityId);
    if (!OPEN_STATUSES.includes(o.status)) throw conflict(NOT_OPEN);
    if (!SCHEDULED_STATUSES.includes(o.status)) throw conflict(NOT_SCHEDULED);
    if (o.exportStatus === 'RUNNING') throw conflict(EXPORT_RUNNING);
    await tx
      .update(facilityOffboardings)
      .set({
        status: 'SCHEDULED',
        exportRecipient: recipient,
        exportStatus: 'RUNNING',
        exportSizeBytes: null,
        exportSha256: null,
        exportPath: null,
        exportFinishedAt: null,
        downloadTokenHash: null,
        downloadExpiresAt: null,
        downloadedAt: null,
      })
      .where(eq(facilityOffboardings.id, id));
    // The replaced export's list goes with it; the new one is listed once it is written.
    await forgetExportPatients(tx, id);
    await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_EXPORT_STARTED, ctx, req, o, {
      replaces: o.exportStatus === 'READY' ? o.exportSha256 : null,
    });
    return o.exportPath;
  });
  removeExportFilesLater(replaced);
  kickExports();
  res.status(202).json(await asDirector(id));
});

/**
 * A single-use download link for the ready export, valid 72 hours: shown once, only its hash is
 * kept, and a new one replaces it. It works until the file is deleted (30 days after the first
 * download, or on closing). The password is asked again.
 */
offboardingRouter.post('/:id/download-link', requireRecentAuth(), async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const { id } = parse(IdParam, req.params);
  const token = `${ctx.userId}.${randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(Date.now() + DOWNLOAD_LINK_HOURS * 3_600_000);
  await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id, facilityId);
    if (!OPEN_STATUSES.includes(o.status)) throw conflict(NOT_OPEN);
    if (o.exportStatus === 'RUNNING') throw conflict(EXPORT_RUNNING);
    if (o.exportStatus !== 'READY' || !o.exportPath) throw conflict(NO_EXPORT);
    if (!(await exportFileExists(o.exportPath))) throw new HttpError(410, 'GONE', EXPORT_GONE);
    await tx
      .update(facilityOffboardings)
      .set({ downloadTokenHash: hashToken(token), downloadExpiresAt: expiresAt })
      .where(eq(facilityOffboardings.id, id));
  });
  res.status(201).json({ path: `/offboarding/download/${token}`, expiresAt });
});

/**
 * "We have our data, close our accounts": a director confirms, once, after the end was scheduled.
 * Nothing is closed now – the administrator closes once the agreed date has passed. The password
 * is asked again.
 */
offboardingRouter.post('/:id/confirm', requireRecentAuth(), async (req, res) => {
  const { ctx, facilityId } = ownFacility(req);
  const { id } = parse(IdParam, req.params);
  await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id, facilityId);
    if (!OPEN_STATUSES.includes(o.status)) throw conflict(NOT_OPEN);
    if (!SCHEDULED_STATUSES.includes(o.status)) throw conflict(NOT_SCHEDULED);
    if (o.directorConfirmedAt) throw conflict('A director has already confirmed.');
    await tx
      .update(facilityOffboardings)
      .set({ directorConfirmedAt: new Date(), directorConfirmedById: ctx.userId })
      .where(eq(facilityOffboardings.id, id));
    await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_CONFIRMED, ctx, req, o, {
      exportDownloaded: o.downloadedAt !== null,
    });
    await notifyOperator(tx, facilityId, {
      title: 'A director of {facility} confirmed that the facility has its data and can be closed',
      vars: { facility: await facilityName(tx, facilityId) },
    });
  });
  res.json(await asDirector(id));
});

/* ------------------------------------------------------------------ administrator ------------ */

const ListQuery = z.object({ state: z.enum(['open', 'closed', 'all']).default('open') });

/** Facilities leaving the service, with counts for the overview: open first, newest first. */
offboardingAdminRouter.get('/offboardings', async (req, res) => {
  const { state } = parse(ListQuery, req.query);
  const now = new Date();
  const where =
    state === 'open'
      ? inArray(facilityOffboardings.status, OPEN_STATUSES)
      : state === 'closed'
        ? notInArray(facilityOffboardings.status, OPEN_STATUSES)
        : undefined;
  const rows = await offboardingsFrom()
    .where(where)
    .orderBy(
      sql`${facilityOffboardings.status} IN ('CLOSED', 'WITHDRAWN')`,
      desc(facilityOffboardings.requestedAt),
    )
    .limit(200);
  const items = rows.map((r) => forAdmin(r, now));
  const open = items.filter((o) => OPEN_STATUSES.includes(o.status));
  res.json({
    items,
    counts: {
      requested: open.filter((o) => o.status === 'REQUESTED').length,
      scheduled: open.filter((o) => SCHEDULED_STATUSES.includes(o.status)).length,
      readyToClose: open.filter((o) => o.closeBlockers.length === 0).length,
    },
  });
});

/** One facility's offboarding (the open or latest one) and its earlier ones. */
offboardingAdminRouter.get('/organizations/:facilityId/offboarding', async (req, res) => {
  const { facilityId } = parse(FacilityParam, req.params);
  const rows = await offboardingsFrom()
    .where(eq(facilityOffboardings.facilityId, facilityId))
    .orderBy(desc(facilityOffboardings.requestedAt))
    .limit(10);
  const now = new Date();
  const items = rows.map((r) => forAdmin(r, now));
  const current = items.find((o) => OPEN_STATUSES.includes(o.status)) ?? items[0] ?? null;
  res.json({ current, past: items.filter((o) => o !== current) });
});

const ScheduleInput = z.object({
  agreedEndAt: IsoDate,
  /** Shown to the facility's directors and, when it cancels the subscription, in its history. */
  note: z.string().trim().min(5).max(1000),
});

/**
 * Schedules the end with the date agreed in the contract (or moves it). The subscription is
 * cancelled for that date through the existing cancel logic, unless it has ended or is cancelled
 * already: as of the agreed date when it has passed, at the end of the period when its last day
 * is the date; otherwise the job ends it when the date has passed (see endPlan). Moving the date
 * first plans again what this offboarding did for the earlier one (replanForMovedDate): a later
 * date withdraws its cancellation for the earlier period's end, and once it has ended the
 * subscription a date still to come is refused until a new one is started. The directors are
 * told.
 */
offboardingAdminRouter.post('/offboardings/:id/schedule', async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  const input = parse(ScheduleInput, req.body);
  assertNoPatientData({ note: input.note });
  const meta = requestMeta(req);
  await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id);
    if (!OPEN_STATUSES.includes(o.status)) throw conflict(NOT_OPEN);
    const { s, cancellationWithdrawn } = await replanForMovedDate(
      tx,
      o,
      await lockSubscriptionOf(tx, o.facilityId),
      input,
      ctx,
      meta,
    );
    const plan = endPlan(s, input.agreedEndAt);
    await tx
      .update(facilityOffboardings)
      .set({
        agreedEndAt: input.agreedEndAt,
        notes: input.note,
        status: o.status === 'REQUESTED' ? 'SCHEDULED' : o.status,
      })
      .where(eq(facilityOffboardings.id, id));
    // The end is agreed: the directors' waiting change requests no longer apply.
    if (s) await closePendingChangeRequests(tx, s.id, 'OFFBOARDING');
    if (plan === 'END_NOW') {
      // As of the agreed date, which has passed – as the job and closing end it – not as of the
      // moment it was scheduled.
      await endSubscription(tx, s!, {
        at: serviceEndOf(input.agreedEndAt),
        actor: ctx,
        meta,
        note: input.note,
      });
    } else if (plan === 'AT_PERIOD_END') {
      await cancelSubscription(tx, s!, { atPeriodEnd: true, reason: input.note }, ctx, meta);
    }
    await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_SCHEDULED, ctx, req, o, {
      agreedEndAt: input.agreedEndAt,
      previous: o.agreedEndAt,
      subscription: plan,
      ...(cancellationWithdrawn ? { cancellationWithdrawn } : {}),
    });
    await notifyFacilityDirectors(tx, o.facilityId, {
      title: 'The end of the service for your facility is agreed for {date}',
      vars: { date: shownDate(input.agreedEndAt) },
      important: true,
    });
  });
  const [row] = await offboardingsFrom().where(eq(facilityOffboardings.id, id));
  res.json(forAdmin(row!));
});

const AdminWithdrawInput = z.object({
  /** Why the facility stays (e.g. a new agreement), recorded in the audit trail. */
  note: z.string().trim().min(5).max(1000),
});

/**
 * The facility stays: the administrator withdraws the request on the facility's word, also once
 * it is scheduled (the end is then agreed in the contract, so only the operator undoes it). Nothing
 * changes for the facility; an export on the server is removed. A subscription cancelled for the
 * end stays so – the administrator reactivates it on the facility page. The directors are told.
 */
offboardingAdminRouter.post('/offboardings/:id/withdraw', async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  const { note } = parse(AdminWithdrawInput, req.body);
  assertNoPatientData({ note });
  const removed = await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id);
    if (!OPEN_STATUSES.includes(o.status)) throw conflict(NOT_OPEN);
    const file = await withdrawIn(tx, o, ctx, req, { by: 'operator', note });
    await notifyFacilityDirectors(tx, o.facilityId, {
      title: 'The request to end the service was withdrawn: your facility stays with Pacient',
      important: true,
    });
    return file;
  });
  removeExportFilesLater(removed);
  const [row] = await offboardingsFrom().where(eq(facilityOffboardings.id, id));
  res.json(forAdmin(row!));
});

/**
 * Closes it, never automatically: only once the agreed date has passed and a director confirmed.
 * In one transaction: every staff account of the facility is disabled and signed out everywhere
 * (patients' accounts are not the facility's and stay), its laboratory connections are switched
 * off, the facility is marked inactive, a subscription still running ends, the offboarding is
 * closed and audited, and the Ministry is told. Nothing clinical is changed or deleted: the
 * records stay in the national record. The export file is deleted. The password is asked again.
 */
offboardingAdminRouter.post('/offboardings/:id/close', requireRecentAuth(), async (req, res) => {
  const ctx = requireAuth(req);
  const { id } = parse(IdParam, req.params);
  const meta = requestMeta(req);
  const now = new Date();
  const removed = await db.transaction(async (tx) => {
    const o = await lockOffboarding(tx, id);
    const blockers = closeBlockers(o, now);
    if (blockers.length) {
      throw new HttpError(
        409,
        'CONFLICT',
        blockers.includes('NOT_SCHEDULED')
          ? NOT_OPEN
          : 'It can be closed once the agreed end date has passed and a director has confirmed.',
        blockers,
      );
    }
    const staff = await tx
      .update(users)
      .set({ isActive: false })
      .where(
        and(
          eq(users.facilityId, o.facilityId),
          sql`${users.role} <> 'PATIENT'`,
          eq(users.isActive, true),
        ),
      )
      .returning({ id: users.id });
    const staffIds = staff.map((u) => u.id);
    const sessions = staffIds.length
      ? await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(inArray(refreshTokens.userId, staffIds), sql`${refreshTokens.revokedAt} IS NULL`),
          )
          .returning({ familyId: refreshTokens.familyId })
      : [];
    const connections = await tx
      .update(integrationClients)
      .set({ isActive: false })
      .where(
        and(eq(integrationClients.facilityId, o.facilityId), eq(integrationClients.isActive, true)),
      )
      .returning({ id: integrationClients.id });
    await tx
      .update(facilities)
      .set({ isActive: false, updatedAt: now })
      .where(eq(facilities.id, o.facilityId));
    const s = await lockSubscriptionOf(tx, o.facilityId);
    const subscriptionEnded = Boolean(s && s.status !== 'CANCELLED' && s.status !== 'EXPIRED');
    if (subscriptionEnded) {
      await endSubscription(tx, s!, {
        // On the agreed date, which has passed (the job normally ended it then already).
        at: serviceEndOf(o.agreedEndAt!),
        actor: ctx,
        meta,
        note: o.notes,
      });
    }
    await tx
      .update(facilityOffboardings)
      .set({
        status: 'CLOSED',
        closedAt: now,
        closedById: ctx.userId,
        exportPath: null,
        downloadTokenHash: null,
        downloadExpiresAt: null,
      })
      .where(eq(facilityOffboardings.id, id));
    await forgetExportPatients(tx, id);
    await auditStep(tx, AuditAction.FACILITY_OFFBOARDING_CLOSED, ctx, req, o, {
      agreedEndAt: o.agreedEndAt,
      accountsDisabled: staffIds.length,
      sessionsEnded: new Set(sessions.map((t) => t.familyId)).size,
      connectionsDisabled: connections.length,
      subscriptionEnded,
    });
    await notifyMinistry(tx, o.facilityId, {
      title:
        '{facility} has left the Pacient service. Its staff accounts are closed; its patients’ records stay in the national record.',
      vars: { facility: await facilityName(tx, o.facilityId) },
    });
    return o.exportPath;
  });
  removeExportFilesLater(removed);
  const [row] = await offboardingsFrom().where(eq(facilityOffboardings.id, id));
  res.json(forAdmin(row!));
});
