import { Router, type Request } from 'express';
import type { Locale } from '../../i18n/index.js';
import { publicNotices } from './notices.service.js';
import { getSettings } from './platform.service.js';

/**
 * Public operator details (name, support contact and hours) and the notices to users
 * (/platform).
 */
export const platformRouter = Router();

const orNull = (v: string | null) => (v?.trim() ? v.trim() : null);
const LOCALES = ['sq', 'sr', 'en'] as const;

/**
 * The reader's language: ?locale= when the page asks for its own (the app's language can differ
 * from the browser's), else the Accept-Language header, else Albanian.
 */
function readerLocale(req: Request): Locale {
  const asked = req.query.locale;
  if (typeof asked === 'string' && (LOCALES as readonly string[]).includes(asked)) {
    return asked as Locale;
  }
  return (req.acceptsLanguages(...LOCALES) || 'sq') as Locale;
}

/**
 * Who runs the service and how to reach them, plus the notices to all users: those showing now
 * (incident first) and maintenance windows of the next 7 days, in the reader's language (Albanian
 * when it was not written). Public: shown in the footer, on the sign-in and legal pages and in the
 * app, so also when nobody is signed in.
 */
platformRouter.get('/info', async (req, res) => {
  const locale = readerLocale(req);
  const [s, notices] = await Promise.all([getSettings(), publicNotices(locale)]);
  // The first notice showing now, as pages loaded before notices could be several read it (a
  // workstation stays open for a whole shift). Removed with the settings' notice columns.
  const first = notices.find((n) => !n.upcoming);
  res.set('Cache-Control', 'no-store');
  res.vary('Accept-Language');
  res.json({
    operatorName: orNull(s.operatorName),
    operatorAddress: orNull(s.operatorAddress),
    supportEmail: orNull(s.supportEmail),
    supportPhone: orNull(s.supportPhone),
    supportHours: orNull(s.supportHours),
    privacyEmail: orNull(s.privacyEmail),
    notices,
    notice: first ? { text: first.text, tone: first.tone, until: first.endsAt } : null,
  });
});
