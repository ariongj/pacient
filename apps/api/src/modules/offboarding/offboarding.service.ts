import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { Encrypter } from 'age-encryption';
import { and, asc, eq, inArray, isNotNull, isNull, lte, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { env, isTest } from '../../config/env.js';
import { db, pool, type Executor } from '../../db/client.js';
import {
  admissions,
  appointments,
  edVisits,
  facilities,
  facilityOffboardings,
  labOrders,
  patients,
  referrals,
  subscriptions,
  users,
} from '../../db/schema.js';
import { badRequest } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { recordRun, registerWorker } from '../../lib/worker-runs.js';
import { audit, AuditAction } from '../audit/audit.service.js';
import type { ViewOptions } from '../clinical/clinical.service.js';
import { buildEverythingBundle } from '../fhir/fhir.service.js';
import { notifyUsers } from '../notifications/notifications.service.js';
import { localDate } from '../scheduling/time.js';
import {
  directorsOf,
  endSubscription,
  lastDayOf,
  localInstant,
  notifyDirectors,
  recordEvent,
  type Subscription,
} from '../subscriptions/subscriptions.service.js';

/**
 * Ending a customer (facility_offboardings): a director asks, the administrator schedules it with
 * the end date agreed in the contract, the facility takes its data with it in an export encrypted
 * to its own key, a director confirms, and the administrator closes it. It is about the facility's
 * staff accounts and its contract, never about health data: patient records stay in the national
 * record, visible to the patient and to every facility that treats them. Round 3, builder C4.
 *
 * The background job ('offboarding', recorded through recordRun) builds the exports, ends the
 * subscription on the agreed date (through the subscription service's own end) and removes export
 * files 30 days after their download. It never logs or records content: counts, sizes and hashes.
 */

export type Offboarding = typeof facilityOffboardings.$inferSelect;
export type OffboardingStatus = Offboarding['status'];
export type ExportStatus = Offboarding['exportStatus'];

/** An offboarding that is neither closed nor withdrawn (one per facility, a unique index). */
export const OPEN_STATUSES: OffboardingStatus[] = ['REQUESTED', 'SCHEDULED', 'EXPORT_READY'];
/** Scheduled by the administrator: the export, the confirmation and closing are possible. */
export const SCHEDULED_STATUSES: OffboardingStatus[] = ['SCHEDULED', 'EXPORT_READY'];

/** How long a director's download link works, and how long a downloaded file is kept. */
export const DOWNLOAD_LINK_HOURS = 72;
export const KEEP_AFTER_DOWNLOAD_DAYS = 30;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WORKER_INTERVAL = 60_000;

/** The view the export is built with: the clinician's (staff) view of the whole record. */
const STAFF_VIEW: ViewOptions = { patientView: false, hideConfidential: false };

/* ------------------------------------------------------------------ dates -------------------- */

/** Today's date in Kosovo ("YYYY-MM-DD"). */
export const todayInKosovo = (now = new Date()) => localDate(now);

/**
 * The moment the service ends: the end of the agreed day in Kosovo (midnight of the next day). The
 * agreed end date is the last day of service.
 */
export function serviceEndOf(agreedEndAt: string): Date {
  const [y, m, d] = agreedEndAt.split('-').map(Number) as [number, number, number];
  return localInstant(y, m, d + 1);
}

/** The agreed end date has passed: its day is over in Kosovo. */
export const agreedEndPassed = (agreedEndAt: string | null, now = new Date()) =>
  agreedEndAt !== null && serviceEndOf(agreedEndAt) <= now;

/* ------------------------------------------------------------------ the subscription -------- */

/**
 * What the agreed end date means for the facility's subscription now:
 *  - NONE: there is none; ENDED: it has ended already;
 *  - CANCELLED: a cancellation is scheduled for the end of a period that ends by then;
 *  - END_NOW: the agreed day is over – it ends now (on that date);
 *  - AT_PERIOD_END: the running period's last day is the agreed date – cancel it at the end of the
 *    period, the subscription's own cancellation, so that it does not renew;
 *  - ON_AGREED_DATE: the agreed date falls inside the running period (or the subscription is
 *    suspended and does not renew) – the job ends it when the date has passed;
 *  - LATER: more periods are to run before the agreed date – it renews as usual, and the job looks
 *    again after each renewal.
 * A period is billed whole, as before: a period that starts on or before the agreed date renews
 * with its invoice, and any credit for its unused days is the operator's (a credit note).
 */
export type EndPlan =
  'NONE' | 'ENDED' | 'CANCELLED' | 'END_NOW' | 'AT_PERIOD_END' | 'ON_AGREED_DATE' | 'LATER';

export function endPlan(s: Subscription | null, agreedEndAt: string, now = new Date()): EndPlan {
  if (!s) return 'NONE';
  if (s.status === 'CANCELLED' || s.status === 'EXPIRED') return 'ENDED';
  const periodEnd =
    s.status === 'TRIAL' ? (s.trialEndsAt ?? s.currentPeriodEnd) : s.currentPeriodEnd;
  const lastDay = localDate(lastDayOf(periodEnd));
  if (s.cancelAtPeriodEnd && lastDay <= agreedEndAt) return 'CANCELLED';
  if (serviceEndOf(agreedEndAt) <= now) return 'END_NOW';
  // A suspended subscription does not renew and can only be cancelled now: it ends on the date.
  if (s.cancelAtPeriodEnd || s.status === 'SUSPENDED') return 'ON_AGREED_DATE';
  if (lastDay === agreedEndAt) return 'AT_PERIOD_END';
  return lastDay > agreedEndAt ? 'ON_AGREED_DATE' : 'LATER';
}

/** The facility's subscription, row-locked for the caller's transaction. */
export async function lockSubscriptionOf(tx: Executor, facilityId: string) {
  const [s] = await tx
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.facilityId, facilityId))
    .for('update');
  return s ?? null;
}

/**
 * The job schedules the cancellation at the end of the period itself (the administrator's
 * scheduling does it through changes.ts with their name): the same change, history entry and
 * notice to the directors as cancelSubscription(), written by the system.
 */
async function cancelAtPeriodEndBySystem(tx: Executor, s: Subscription, note: string | null) {
  await tx.update(subscriptions).set({ cancelAtPeriodEnd: true }).where(eq(subscriptions.id, s.id));
  const endsAt = s.status === 'TRIAL' ? (s.trialEndsAt ?? s.currentPeriodEnd) : s.currentPeriodEnd;
  await recordEvent(tx, {
    subscription: s,
    type: 'CANCELLATION_SCHEDULED',
    actor: null,
    data: { endsAt },
    note,
  });
  await notifyDirectors(tx, s.facilityId, 'Your facility’s subscription will end on {date}', {
    date: endsAt,
  });
}

/* ------------------------------------------------------------------ the export recipient ---- */

export const RECIPIENT_REFUSED =
  'This is not an age public key. A public key starts with age1 and is printed by age-keygen.';
export const SECRET_KEY_REFUSED =
  'This is a secret key: never share it. Enter the public key (age1…) that belongs to it.';

/**
 * The facility's age public key, checked by the age library itself (a key it cannot encrypt to is
 * refused) and within the database's limit: X25519 keys (age1…) and tag keys (age1tag1…); the
 * post-quantum keys are too long for the column. A secret key pasted by mistake is refused with
 * its own message, and never stored or logged.
 */
export function validateRecipient(raw: string): string {
  const key = raw.trim();
  if (/^AGE-SECRET-KEY-/i.test(key)) throw badRequest(SECRET_KEY_REFUSED);
  const lower = key.toLowerCase();
  // bech32 is either all lower or all upper case; age prints it in lower case.
  if (key !== lower && key !== key.toUpperCase()) throw badRequest(RECIPIENT_REFUSED);
  if (lower.length > 100 || !/^age1[0-9a-z]+$/.test(lower)) throw badRequest(RECIPIENT_REFUSED);
  try {
    new Encrypter().addRecipient(lower);
  } catch {
    throw badRequest(RECIPIENT_REFUSED);
  }
  return lower;
}

/* ------------------------------------------------------------------ files ------------------- */

/** OFFBOARDING_EXPORT_DIR, created with mode 0700 (only the API's own user may enter it). */
export async function exportDir(): Promise<string> {
  const dir = path.resolve(env.OFFBOARDING_EXPORT_DIR);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  return dir;
}

const EXPORT_SUFFIX = '.ndjson.age';
const MANIFEST_SUFFIX = '.patients';
const PARTIAL_SUFFIX = '.partial';
/** The files of one export: generated names only, never a path from outside. */
const FILE_NAME = /^[0-9a-f-]{36}-\d{13}\.ndjson\.age$/;

/**
 * The patients of an export, one id per line, next to it: each patient's access log records the
 * download (as EXPORT), and the encrypted file cannot be read on the server to find out who is in
 * it. Ids only; deleted with the export.
 */
const manifestOf = (exportName: string) =>
  exportName.slice(0, -EXPORT_SUFFIX.length) + MANIFEST_SUFFIX;

async function filePath(name: string) {
  if (!FILE_NAME.test(name)) throw new Error('Unexpected export file name');
  return path.join(await exportDir(), name);
}

/** Removes an export and its list of patients; a file already gone is not an error. */
export async function removeExportFiles(name: string | null | undefined): Promise<void> {
  if (!name || !FILE_NAME.test(name)) return;
  const dir = await exportDir();
  await rm(path.join(dir, name), { force: true });
  await rm(path.join(dir, manifestOf(name)), { force: true });
}

/** The same, after the transaction that forgot the file: a failure is left to the job's sweep. */
export function removeExportFilesLater(name: string | null | undefined) {
  void removeExportFiles(name).catch((err: unknown) =>
    logger.warn({ err: (err as Error).name }, 'Could not remove an offboarding export'),
  );
}

/** The patient ids listed next to an export. */
export async function exportedPatients(exportName: string): Promise<string[]> {
  const text = await readFile(path.join(await exportDir(), manifestOf(exportName)), 'utf8');
  const ids = text.split('\n').filter(Boolean);
  if (ids.some((id) => !/^[0-9a-f-]{36}$/.test(id))) throw new Error('Unreadable patient list');
  return ids;
}

/** Whether the export file is still on the server. */
export async function exportFileExists(name: string | null): Promise<boolean> {
  if (!name || !FILE_NAME.test(name)) return false;
  try {
    return (await stat(await filePath(name))).isFile();
  } catch {
    return false;
  }
}

/** A read stream of an export, for the director's download. */
export async function openExport(name: string) {
  return createReadStream(await filePath(name));
}

/* ------------------------------------------------------------------ building the export ----- */

/**
 * The export's FHIR base: the address of the service the record lives in. The links are
 * identifiers of the national record; reading the export needs none of them.
 */
const exportBase = () => `${new URL(env.WEB_APP_URL).origin}/api/v1`;

/** The patients whose primary facility is this facility (merged duplicates excepted). */
export async function patientsOf(facilityId: string, executor: Executor = db) {
  const rows = await executor
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.primaryFacilityId, facilityId), isNull(patients.mergedIntoId)))
    .orderBy(asc(patients.id));
  return rows.map((r) => r.id);
}

type Line = Record<string, unknown>;

/**
 * The lines of the export: a manifest, then for each patient the Patient/$everything bundle (the
 * FHIR service, FULL purpose, the staff view) followed by one line of metadata per document of
 * that patient (the files themselves stay in the national record), and an end line with the
 * counts, so a reader can tell that the file is complete.
 */
async function* exportLines(
  facility: { id: string; code: string; name: string },
  patientIds: string[],
  counts: { patients: number; resources: number; documents: number },
): AsyncGenerator<string> {
  const base = exportBase();
  const createdAt = new Date().toISOString();
  yield JSON.stringify({
    kind: 'pacient.facility-export',
    version: 1,
    createdAt,
    fhirVersion: '4.0.1',
    facility,
    patients: patientIds.length,
    description:
      'One FHIR R4 Bundle (Patient/$everything) per line for each patient whose primary facility is this facility, each followed by one line of metadata per document of that patient; the last line has the counts. Patient records stay in the national record.',
  } satisfies Line);
  for (const patientId of patientIds) {
    const bundle = await buildEverythingBundle(patientId, {
      view: STAFF_VIEW,
      purpose: 'FULL',
      apiBase: base,
      fhirBase: `${base}/fhir`,
      selfUrl: `${base}/fhir/Patient/${patientId}/$everything`,
    });
    counts.patients++;
    counts.resources += bundle.total;
    yield JSON.stringify(bundle);
    for (const { resource } of bundle.entry) {
      if (resource.resourceType !== 'DocumentReference') continue;
      const attachment = (resource.content as { attachment?: Line }[] | undefined)?.[0]?.attachment;
      const sha256 = (attachment?.extension as { valueString?: string }[] | undefined)?.[0]
        ?.valueString;
      counts.documents++;
      yield JSON.stringify({
        kind: 'pacient.document',
        patientId,
        documentId: resource.id,
        title: resource.description ?? null,
        category: (resource.type as { text?: string } | undefined)?.text ?? null,
        date: resource.date ?? null,
        status: resource.status ?? null,
        contentType: attachment?.contentType ?? null,
        sizeBytes: attachment?.size ?? null,
        sha256: sha256 ?? null,
      } satisfies Line);
    }
  }
  yield JSON.stringify({
    kind: 'pacient.export-end',
    createdAt,
    patients: counts.patients,
    documents: counts.documents,
    resources: counts.resources,
  } satisfies Line);
}

/** A byte stream of lines, produced as the encryption asks for them (one patient at a time). */
function linesStream(lines: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await lines.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(`${next.value}\n`));
    },
    async cancel() {
      await lines.return(undefined);
    },
  });
}

/**
 * Writes the encrypted export to `target` (a new file, mode 0600) and returns its size and
 * SHA-256 – of the encrypted file, which is what the director downloads and can check.
 */
async function writeEncrypted(
  target: string,
  recipient: string,
  lines: AsyncGenerator<string>,
): Promise<{ sizeBytes: number; sha256: string }> {
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const encrypted = await encrypter.encrypt(linesStream(lines));
  const hash = createHash('sha256');
  let sizeBytes = 0;
  const measure = new Transform({
    transform(chunk: Buffer, _enc, done) {
      hash.update(chunk);
      sizeBytes += chunk.length;
      done(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(encrypted as unknown as NodeReadableStream<Uint8Array>),
    measure,
    createWriteStream(target, { flags: 'wx', mode: 0o600 }),
  );
  return { sizeBytes, sha256: hash.digest('hex') };
}

/** Exports being built in this process (another instance holds the database lock of its own). */
const building = new Set<string>();

/** A session lock per offboarding, so that two API instances never build the same export. */
const lockKey = (id: string) => `offboarding-export:${id}`;

export interface ExportResult {
  patients: number;
  documents: number;
  resources: number;
  sizeBytes: number;
}

/**
 * Builds the export of one offboarding whose export is RUNNING: the patients of the facility now,
 * one encrypted file under OFFBOARDING_EXPORT_DIR and the list of its patients next to it. When
 * it is written, the offboarding records size, hash and file (EXPORT_READY), audited by the system
 * with size and hash only, and the directors are told. When the offboarding changed meanwhile
 * (withdrawn, closed, another export started) the files are removed. A failure marks the export
 * FAILED, tells the directors and is thrown for the job's record (its text, never content).
 * Returns null when there was nothing to build here.
 */
export async function buildExport(id: string): Promise<ExportResult | null> {
  if (building.has(id)) return null;
  building.add(id);
  const client = await pool.connect();
  let locked = false;
  try {
    const lock = await client.query<{ ok: boolean }>(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS ok',
      [lockKey(id)],
    );
    locked = Boolean(lock.rows[0]?.ok);
    if (!locked) return null;
    const [row] = await db
      .select({ o: facilityOffboardings, facility: facilities })
      .from(facilityOffboardings)
      .innerJoin(facilities, eq(facilities.id, facilityOffboardings.facilityId))
      .where(eq(facilityOffboardings.id, id));
    if (!row || row.o.exportStatus !== 'RUNNING' || !row.o.exportRecipient) return null;
    const { o, facility } = row;
    const recipient = o.exportRecipient!;
    const dir = await exportDir();
    const name = `${o.id}-${Date.now()}${EXPORT_SUFFIX}`;
    const target = path.join(dir, name);
    const partial = `${target}${PARTIAL_SUFFIX}`;
    const counts = { patients: 0, resources: 0, documents: 0 };
    try {
      const ids = await patientsOf(o.facilityId);
      await writeFile(path.join(dir, manifestOf(name)), ids.map((p) => `${p}\n`).join(''), {
        flag: 'wx',
        mode: 0o600,
      });
      const written = await writeEncrypted(
        partial,
        recipient,
        exportLines({ id: facility.id, code: facility.code, name: facility.name }, ids, counts),
      );
      await rename(partial, target);
      const finished = await db.transaction(async (tx) => {
        const [done] = await tx
          .update(facilityOffboardings)
          .set({
            exportStatus: 'READY',
            exportSizeBytes: written.sizeBytes,
            exportSha256: written.sha256,
            exportPath: name,
            exportFinishedAt: new Date(),
            status: 'EXPORT_READY',
          })
          .where(
            and(
              eq(facilityOffboardings.id, o.id),
              eq(facilityOffboardings.exportStatus, 'RUNNING'),
              eq(facilityOffboardings.exportRecipient, recipient),
              inArray(facilityOffboardings.status, SCHEDULED_STATUSES),
            ),
          )
          .returning({ id: facilityOffboardings.id });
        if (!done) return false;
        // The system's entry is listed in the administrative audit: size and hash only.
        await audit(
          {
            action: AuditAction.FACILITY_OFFBOARDING_EXPORT_READY,
            actor: null,
            resourceType: 'facility',
            resourceId: o.facilityId,
            metadata: { sizeBytes: written.sizeBytes, sha256: written.sha256 },
          },
          tx,
        );
        await notifyFacilityDirectors(tx, o.facilityId, {
          title: 'The export of your facility’s data is ready to download',
          important: true,
        });
        return true;
      });
      if (!finished) {
        await removeExportFiles(name);
        return null;
      }
      return { ...counts, sizeBytes: written.sizeBytes };
    } catch (err) {
      await rm(partial, { force: true }).catch(() => undefined);
      await removeExportFiles(name).catch(() => undefined);
      await db.transaction(async (tx) => {
        const [failed] = await tx
          .update(facilityOffboardings)
          .set({ exportStatus: 'FAILED', exportFinishedAt: new Date() })
          .where(
            and(
              eq(facilityOffboardings.id, o.id),
              eq(facilityOffboardings.exportStatus, 'RUNNING'),
              eq(facilityOffboardings.exportRecipient, recipient),
            ),
          )
          .returning({ id: facilityOffboardings.id });
        if (failed) {
          await notifyFacilityDirectors(tx, o.facilityId, {
            title:
              'The export of your facility’s data failed. Start it again on the End the service page; if it fails again, contact the operator.',
            important: true,
          });
        }
      });
      throw err;
    }
  } finally {
    if (locked) {
      await client
        .query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey(id)])
        .catch(() => undefined);
    }
    client.release();
    building.delete(id);
  }
}

/**
 * Builds every export that waits (or only those of `ids`), one after another, each recorded as a
 * run of the 'offboarding' job with its counts. Returns how many were built here.
 */
export async function runPendingExports(opts: { ids?: string[] } = {}): Promise<number> {
  const rows = await db
    .select({ id: facilityOffboardings.id })
    .from(facilityOffboardings)
    .where(
      and(
        eq(facilityOffboardings.exportStatus, 'RUNNING'),
        opts.ids ? inArray(facilityOffboardings.id, opts.ids) : undefined,
      ),
    )
    .orderBy(asc(facilityOffboardings.requestedAt));
  let built = 0;
  for (const { id } of rows) {
    if (await recordRun('offboarding', () => buildExport(id))) built++;
  }
  return built;
}

let exporting: Promise<number> | null = null;

/** Starts building waiting exports in the background unless this process already does. */
export function kickExports(): void {
  if (isTest || exporting) return;
  exporting = runPendingExports().finally(() => {
    exporting = null;
  });
}

/* ------------------------------------------------------------------ notifications ----------- */

export const DIRECTOR_PAGE = '/director/end-service';
export const adminPage = (facilityId: string) => `/admin/organizations/${facilityId}`;

/** The facility's active directors, by notification (to the End the service page). */
export async function notifyFacilityDirectors(
  executor: Executor,
  facilityId: string,
  n: { title: string; vars?: Record<string, string | number | Date>; important?: boolean },
) {
  const ids = await directorsOf(facilityId, executor);
  await notifyUsers(ids, { type: 'offboarding', link: DIRECTOR_PAGE, ...n }, executor);
}

/** Every active administrator of the operator, by an important notification. */
export async function notifyOperator(
  executor: Executor,
  facilityId: string,
  n: { title: string; vars?: Record<string, string | number | Date> },
) {
  const admins = await executor
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true), isNotNull(users.passwordHash)));
  await notifyUsers(
    admins.map((a) => a.id),
    { type: 'offboarding', link: adminPage(facilityId), important: true, ...n },
    executor,
  );
}

/** Every active Ministry account: a facility left the national service. */
export async function notifyMinistry(
  executor: Executor,
  facilityId: string,
  n: { title: string; vars?: Record<string, string | number | Date> },
) {
  const ministry = await executor
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'MINISTRY'), eq(users.isActive, true)));
  await notifyUsers(
    ministry.map((m) => m.id),
    {
      type: 'offboarding',
      link: `/ministry/facilities/${facilityId}`,
      important: true,
      ...n,
    },
    executor,
  );
}

/** A date as the notifications show it: 31.03.2027 (the same in every language). */
export const shownDate = (isoDate: string) => isoDate.split('-').reverse().join('.');

/* ------------------------------------------------------------------ reading ------------------ */

const requester = alias(users, 'offboarding_requester');
const confirmer = alias(users, 'offboarding_confirmer');
const closer = alias(users, 'offboarding_closer');

const columns = {
  o: facilityOffboardings,
  facilityName: facilities.name,
  facilityCode: facilities.code,
  facilityActive: facilities.isActive,
  requestedByName: requester.fullName,
  confirmedByName: confirmer.fullName,
  closedByName: closer.fullName,
};

export const offboardingsFrom = () =>
  db
    .select(columns)
    .from(facilityOffboardings)
    .innerJoin(facilities, eq(facilities.id, facilityOffboardings.facilityId))
    .innerJoin(requester, eq(requester.id, facilityOffboardings.requestedById))
    .leftJoin(confirmer, eq(confirmer.id, facilityOffboardings.directorConfirmedById))
    .leftJoin(closer, eq(closer.id, facilityOffboardings.closedById));

type Row = Awaited<ReturnType<typeof offboardingsFrom>>[number];

/** What still stands between this offboarding and closing (empty: it can be closed). */
export type CloseBlocker = 'NOT_SCHEDULED' | 'END_NOT_PASSED' | 'NOT_CONFIRMED' | 'EXPORT_RUNNING';

export function closeBlockers(o: Offboarding, now = new Date()): CloseBlocker[] {
  if (!SCHEDULED_STATUSES.includes(o.status)) return ['NOT_SCHEDULED'];
  const blockers: CloseBlocker[] = [];
  if (!agreedEndPassed(o.agreedEndAt, now)) blockers.push('END_NOT_PASSED');
  if (!o.directorConfirmedAt) blockers.push('NOT_CONFIRMED');
  if (o.exportStatus === 'RUNNING') blockers.push('EXPORT_RUNNING');
  return blockers;
}

/** What both sides see. The export: status, size, hash and dates – never its file or content. */
function common(r: Row, now: Date) {
  const o = r.o;
  return {
    id: o.id,
    facilityId: o.facilityId,
    facilityName: r.facilityName,
    status: o.status,
    requestedAt: o.requestedAt,
    requestedByName: r.requestedByName,
    reason: o.reason,
    wishedEndAt: o.wishedEndAt,
    agreedEndAt: o.agreedEndAt,
    agreedEndPassed: agreedEndPassed(o.agreedEndAt, now),
    notes: o.notes,
    export: {
      status: o.exportStatus,
      sizeBytes: o.exportSizeBytes,
      sha256: o.exportSha256,
      finishedAt: o.exportFinishedAt,
      downloadedAt: o.downloadedAt,
      /** The file is still on the server (deleted 30 days after the download or on closing). */
      onServer: o.exportStatus === 'READY' && o.exportPath !== null,
      deleteAfter:
        o.downloadedAt && o.exportPath
          ? new Date(o.downloadedAt.getTime() + KEEP_AFTER_DOWNLOAD_DAYS * DAY)
          : null,
    },
    directorConfirmedAt: o.directorConfirmedAt,
    directorConfirmedByName: r.confirmedByName,
    closedAt: o.closedAt,
    closeBlockers: closeBlockers(o, now),
  };
}

/** The administrator's view: no key, no file, no link – status, size and hash of the export. */
export function forAdmin(r: Row, now = new Date()) {
  return {
    ...common(r, now),
    facilityCode: r.facilityCode,
    facilityActive: r.facilityActive,
    closedByName: r.closedByName,
  };
}

/**
 * The directors' view: also the key the export is encrypted to and until when a download link
 * works. Who closed it for the operator stays with the operator, as in the subscription history.
 */
export function forDirector(r: Row, now = new Date()) {
  const o = r.o;
  const linkActive =
    o.downloadTokenHash !== null && o.downloadExpiresAt !== null && o.downloadExpiresAt > now;
  return {
    ...common(r, now),
    exportRecipient: o.exportRecipient,
    linkExpiresAt: linkActive ? o.downloadExpiresAt : null,
  };
}

/**
 * Work still open at the facility, for its directors before they confirm (counts only, never
 * shown to the operator): patients admitted or in the emergency department, appointments to come,
 * referrals waiting for the facility and laboratory orders without a result. Closing does not
 * wait for them; the directors move or finish them first.
 */
export async function openWork(facilityId: string, now = new Date()) {
  const count = sql<number>`count(*)::int`;
  const [[admitted], [emergency], [booked], [referred], [lab]] = await Promise.all([
    db
      .select({ n: count })
      .from(admissions)
      .where(and(eq(admissions.facilityId, facilityId), eq(admissions.status, 'ADMITTED'))),
    db
      .select({ n: count })
      .from(edVisits)
      .where(
        and(
          eq(edVisits.facilityId, facilityId),
          inArray(edVisits.status, ['WAITING', 'IN_TREATMENT']),
        ),
      ),
    db
      .select({ n: count })
      .from(appointments)
      .where(
        and(
          eq(appointments.facilityId, facilityId),
          inArray(appointments.status, ['REQUESTED', 'CONFIRMED']),
          sql`${appointments.scheduledAt} >= ${now}`,
        ),
      ),
    db
      .select({ n: count })
      .from(referrals)
      .where(
        and(
          eq(referrals.toFacilityId, facilityId),
          inArray(referrals.status, ['PENDING', 'ACCEPTED']),
        ),
      ),
    db
      .select({ n: count })
      .from(labOrders)
      .where(
        and(
          eq(labOrders.facilityId, facilityId),
          inArray(labOrders.status, ['ORDERED', 'RECEIVED', 'IN_PROGRESS']),
        ),
      ),
  ]);
  return {
    admitted: admitted?.n ?? 0,
    inEmergency: emergency?.n ?? 0,
    upcomingAppointments: booked?.n ?? 0,
    referralsWaiting: referred?.n ?? 0,
    labOrdersOpen: lab?.n ?? 0,
  };
}

/* ------------------------------------------------------------------ the job ----------------- */

export interface OffboardingRunResult {
  subscriptionsEnded: number;
  cancellationsScheduled: number;
  filesDeleted: number;
  exportsWaiting: number;
}

/**
 * One pass of the job (besides the exports, which are built in their own runs):
 *  - a subscription whose agreed end date has passed ends on that date, through the subscription
 *    service's end (history, directors told), written by the system; one whose running period
 *    ends with the agreed date is cancelled at the end of the period, so that it does not renew;
 *  - an export downloaded 30 days ago is deleted (its status, size and hash stay);
 *  - files in the export directory that no offboarding refers to any more (left by a failed
 *    removal, a crash or a closed offboarding) are deleted after an hour.
 * Idempotent; each subscription in its own transaction.
 */
export async function runOffboardingWorker(
  now = new Date(),
  opts: { facilityIds?: string[] } = {},
): Promise<OffboardingRunResult> {
  const result: OffboardingRunResult = {
    subscriptionsEnded: 0,
    cancellationsScheduled: 0,
    filesDeleted: 0,
    exportsWaiting: 0,
  };
  const scheduled = await db
    .select({
      id: facilityOffboardings.id,
      facilityId: facilityOffboardings.facilityId,
      agreedEndAt: facilityOffboardings.agreedEndAt,
    })
    .from(facilityOffboardings)
    .innerJoin(subscriptions, eq(subscriptions.facilityId, facilityOffboardings.facilityId))
    .where(
      and(
        inArray(facilityOffboardings.status, SCHEDULED_STATUSES),
        isNotNull(facilityOffboardings.agreedEndAt),
        notInArray(subscriptions.status, ['CANCELLED', 'EXPIRED']),
        opts.facilityIds ? inArray(facilityOffboardings.facilityId, opts.facilityIds) : undefined,
      ),
    );
  for (const row of scheduled) {
    try {
      await db.transaction(async (tx) => {
        const [o] = await tx
          .select()
          .from(facilityOffboardings)
          .where(eq(facilityOffboardings.id, row.id))
          .for('update');
        if (!o || !SCHEDULED_STATUSES.includes(o.status) || !o.agreedEndAt) return;
        const s = await lockSubscriptionOf(tx, o.facilityId);
        const plan = endPlan(s, o.agreedEndAt, now);
        if (plan === 'END_NOW') {
          await endSubscription(tx, s!, {
            at: serviceEndOf(o.agreedEndAt),
            actor: null,
            now,
            note: o.notes,
          });
          result.subscriptionsEnded++;
        } else if (plan === 'AT_PERIOD_END') {
          await cancelAtPeriodEndBySystem(tx, s!, o.notes);
          result.cancellationsScheduled++;
        }
      });
    } catch (err) {
      // One facility must not stop the others; the run's counts show what was done.
      logger.error({ err: (err as Error).name, offboardingId: row.id }, 'Offboarding step failed');
    }
  }

  // Downloaded 30 days ago: the file goes, what it was (status, size, hash) stays.
  const expired = await db
    .select({ id: facilityOffboardings.id, path: facilityOffboardings.exportPath })
    .from(facilityOffboardings)
    .where(
      and(
        isNotNull(facilityOffboardings.exportPath),
        isNotNull(facilityOffboardings.downloadedAt),
        lte(
          facilityOffboardings.downloadedAt,
          new Date(now.getTime() - KEEP_AFTER_DOWNLOAD_DAYS * DAY),
        ),
        opts.facilityIds ? inArray(facilityOffboardings.facilityId, opts.facilityIds) : undefined,
      ),
    );
  for (const e of expired) {
    const [forgotten] = await db
      .update(facilityOffboardings)
      .set({ exportPath: null, downloadTokenHash: null, downloadExpiresAt: null })
      .where(and(eq(facilityOffboardings.id, e.id), eq(facilityOffboardings.exportPath, e.path!)))
      .returning({ id: facilityOffboardings.id });
    if (!forgotten) continue;
    await removeExportFiles(e.path);
    result.filesDeleted++;
  }
  result.filesDeleted += await sweepFiles(now);

  const [waiting] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(facilityOffboardings)
    .where(eq(facilityOffboardings.exportStatus, 'RUNNING'));
  result.exportsWaiting = waiting?.n ?? 0;
  return result;
}

/**
 * Deletes export files that no offboarding refers to (and stray partial files) once they are an
 * hour old: the export of a closed or withdrawn offboarding, one downloaded 30 days ago, one whose
 * removal failed. A file being written is younger than an hour, or its offboarding still refers
 * to it once written.
 */
export async function sweepFiles(now = new Date()): Promise<number> {
  const dir = await exportDir();
  const names = await readdir(dir);
  if (!names.length) return 0;
  const kept = await db
    .select({ path: facilityOffboardings.exportPath })
    .from(facilityOffboardings)
    .where(isNotNull(facilityOffboardings.exportPath));
  const keep = new Set(kept.flatMap((k) => (k.path ? [k.path, manifestOf(k.path)] : [])));
  let deleted = 0;
  for (const name of names) {
    if (keep.has(name)) continue;
    const exportFile =
      name.endsWith(EXPORT_SUFFIX) || name.endsWith(EXPORT_SUFFIX + PARTIAL_SUFFIX);
    if (!exportFile && !name.endsWith(MANIFEST_SUFFIX)) continue;
    const full = path.join(dir, name);
    try {
      const info = await stat(full);
      if (!info.isFile() || now.getTime() - info.mtimeMs < HOUR) continue;
      await rm(full, { force: true });
      if (name.endsWith(EXPORT_SUFFIX)) deleted++;
    } catch {
      /* gone meanwhile */
    }
  }
  return deleted;
}

let timer: ReturnType<typeof setInterval> | undefined;
let first: ReturnType<typeof setTimeout> | undefined;

function runSafely() {
  void recordRun('offboarding', () => runOffboardingWorker()).then((r) => {
    if (r && (r.subscriptionsEnded || r.cancellationsScheduled || r.filesDeleted)) {
      logger.info(r, 'Offboarding job');
    }
    if (r?.exportsWaiting) kickExports();
  });
}

/**
 * Every minute (first run a minute after start): the job is cheap when nothing waits, and an
 * export starts within a minute even when it was asked for on another instance. Not in tests.
 */
export function startOffboardingWorker(): void {
  if (isTest || timer) return;
  first = setTimeout(runSafely, WORKER_INTERVAL);
  first.unref();
  registerWorker('offboarding', WORKER_INTERVAL);
  timer = setInterval(runSafely, WORKER_INTERVAL);
  timer.unref();
}

export function stopOffboardingWorker(): void {
  if (first) clearTimeout(first);
  if (timer) clearInterval(timer);
  first = undefined;
  timer = undefined;
}
