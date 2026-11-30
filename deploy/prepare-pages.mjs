import { copyFile, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const out = path.resolve('apps/web/dist');
/** Bundled code and styles, and the app icons of the installable web app (manifest). */
const allowedDirs = new Set(['assets', 'icons']);
const allowed = new Set([
  '.html',
  '.js',
  '.css',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.webmanifest',
]);
const PRIVATE_MATERIAL =
  /-----BEGIN .*PRIVATE KEY-----|postgres(?:ql)?:\/\/|sourceMappingURL=|sk-proj-/;
async function inspect(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Symlinks are forbidden in the public artifact');
    if (entry.isDirectory()) {
      if (!allowedDirs.has(entry.name) || dir !== out) {
        throw new Error(`Unexpected artifact directory: ${path.relative(out, full)}`);
      }
      await inspect(full);
    } else {
      if (!allowed.has(path.extname(entry.name)) || entry.name.startsWith('.')) {
        throw new Error(`Unexpected artifact file: ${entry.name}`);
      }
      if (/\.(js|html|css|webmanifest)$/.test(entry.name)) {
        const text = await readFile(full, 'utf8');
        if (PRIVATE_MATERIAL.test(text)) {
          throw new Error(`Potential private material in public artifact: ${entry.name}`);
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ status.json ------------- */

const STATUS_MAX = 500;
const STATUS_LOCALES = ['sq', 'sr', 'en'];

/**
 * A date and time with its offset from UTC: `2026-11-29T12:30:00+01:00` or `…Z`. A time without
 * one would be read in the build machine's zone (UTC on GitHub's runners), and readers in Kosovo
 * would see it an hour or two off.
 */
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;

/** A control character (a line break, a tab, an escape): not part of a one-line message. */
const hasControl = (s) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/** A message: plain text on one line, at most 500 characters; empty means none. */
function statusText(value, where) {
  if (typeof value !== 'string' || value.length > STATUS_MAX || hasControl(value)) {
    throw new Error(
      `${where}: a message is plain text on one line, at most ${STATUS_MAX} characters`,
    );
  }
  return value.trim() || null;
}

/**
 * The status of the service shown at sign-in while the API cannot be reached (the web app fetches
 * status.json from its own origin): the operator's message from deploy/status.json, or the one
 * given when the workflow is run by hand (PAGES_STATUS_MESSAGE), which then carries the time of
 * the build. Only a message – one text, or one per language (sq, sr, en) – and a time with its
 * offset from UTC: anything else in the file stops the build, so nothing more can be published
 * through it. The time is written in UTC (…Z), which the web app reads as such.
 */
async function serviceStatus() {
  const input = process.env.PAGES_STATUS_MESSAGE;
  if (input?.trim()) {
    return {
      message: statusText(input, 'PAGES_STATUS_MESSAGE'),
      updatedAt: new Date().toISOString(),
    };
  }
  let raw;
  try {
    raw = JSON.parse(await readFile(path.resolve('deploy/status.json'), 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return { message: null, updatedAt: null };
    throw new Error(`deploy/status.json: ${err.message}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('deploy/status.json: an object with "message" and "updatedAt"');
  }
  const unexpected = Object.keys(raw).filter((k) => k !== 'message' && k !== 'updatedAt');
  if (unexpected.length) throw new Error(`deploy/status.json: unexpected ${unexpected.join(', ')}`);

  let message = raw.message ?? null;
  if (typeof message === 'string') {
    message = statusText(message, 'deploy/status.json message');
  } else if (message && typeof message === 'object' && !Array.isArray(message)) {
    const byLocale = {};
    for (const [locale, text] of Object.entries(message)) {
      if (!STATUS_LOCALES.includes(locale)) {
        throw new Error(`deploy/status.json: message languages are ${STATUS_LOCALES.join(', ')}`);
      }
      const value = statusText(text, `deploy/status.json message.${locale}`);
      if (value) byLocale[locale] = value;
    }
    message = Object.keys(byLocale).length ? byLocale : null;
  } else if (message !== null) {
    throw new Error('deploy/status.json: "message" is a text, one text per language, or null');
  }

  const updatedAt = raw.updatedAt ?? null;
  if (
    updatedAt !== null &&
    (typeof updatedAt !== 'string' ||
      !WITH_OFFSET.test(updatedAt) ||
      Number.isNaN(Date.parse(updatedAt)))
  ) {
    throw new Error(
      'deploy/status.json: "updatedAt" is a date and time with its offset from UTC (2026-11-29T12:30:00+01:00) or null',
    );
  }
  return { message, updatedAt: updatedAt && new Date(updatedAt).toISOString() };
}

// Files this script writes itself: removed first, so a dry run can be repeated on one build.
for (const own of ['404.html', '.nojekyll', 'CNAME', 'status.json'])
  await rm(path.join(out, own), { force: true });
await inspect(out);
await copyFile(path.join(out, 'index.html'), path.join(out, '404.html'));
await writeFile(path.join(out, '.nojekyll'), '');
const status = `${JSON.stringify(await serviceStatus(), null, 2)}\n`;
if (PRIVATE_MATERIAL.test(status)) throw new Error('Potential private material in status.json');
await writeFile(path.join(out, 'status.json'), status);
const domain = process.env.PAGES_CUSTOM_DOMAIN;
if (domain) {
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(domain)) {
    throw new Error('Invalid Pages custom domain');
  }
  await writeFile(path.join(out, 'CNAME'), `${domain}\n`);
}
console.log('Verified frontend-only Pages artifact; deep-link fallback and status.json prepared.');
