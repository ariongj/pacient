import { useEffect, useState } from 'react';
import { usePlatformInfo, type NoticeKind, type PlatformNotice as Notice } from '../api/platform';
import { formatDateTime } from '../format';
import { getLocale, t } from '../i18n';
import { Alert } from './ui';

/** The longest delay a browser timer accepts (about 24.8 days); longer waits are chained. */
const MAX_TIMER_MS = 2_147_483_647;

/** Shown first: an incident, then maintenance under way, then information. */
const KIND_ORDER: Record<NoticeKind, number> = { INCIDENT: 0, MAINTENANCE: 1, INFO: 2 };

const time = (v: string | null) => (v ? new Date(v).getTime() : null);

/**
 * The notices as they stand at `now`: those showing (incident first) and then the maintenance
 * windows still to come, by their start. One that has ended is gone; one that has started is
 * shown as under way – without waiting for the next refresh.
 */
function noticesAt(notices: Notice[], now: number) {
  return notices
    .filter((n) => {
      const end = time(n.endsAt);
      return (end === null || end > now) && (time(n.startsAt)! <= now || n.kind === 'MAINTENANCE');
    })
    .map((n) => ({ ...n, upcoming: time(n.startsAt)! > now }))
    .sort(
      (a, b) =>
        Number(a.upcoming) - Number(b.upcoming) ||
        (a.upcoming ? 0 : KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) ||
        time(a.startsAt)! - time(b.startsAt)!,
    );
}

/** When the list next changes by the clock alone: the next start or end still to come. */
function nextChange(notices: Notice[], now: number): number | null {
  const times = notices
    .flatMap((n) => [time(n.startsAt), time(n.endsAt)])
    .filter((v): v is number => v !== null && v > now);
  return times.length ? Math.min(...times) : null;
}

function heading(n: Notice): string | undefined {
  if (n.kind === 'INCIDENT') return t('Service disruption');
  if (n.kind !== 'MAINTENANCE') return undefined;
  if (!n.upcoming) return t('Maintenance in progress');
  return n.endsAt
    ? t('Planned maintenance from {start} to {end}', {
        start: formatDateTime(n.startsAt),
        end: formatDateTime(n.endsAt),
      })
    : t('Planned maintenance from {start}', { start: formatDateTime(n.startsAt) });
}

/**
 * The operator's notices to every user – an incident, maintenance under way or planned for the
 * next days, information – at the top of every page, and on the sign-in and public pages for
 * those not signed in. Each appears at its start and disappears at its end without waiting for the
 * next refresh. Never printed: they have no place on a discharge summary or a report.
 */
export function PlatformNotice() {
  const info = usePlatformInfo();
  const notices = info.data?.notices;
  const [now, setNow] = useState(() => Date.now());
  const next = notices ? nextChange(notices, now) : null;
  useEffect(() => {
    if (next === null) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(next - Date.now(), 0), MAX_TIMER_MS),
    );
    return () => window.clearTimeout(timer);
  }, [next, now]);

  const shown = notices ? noticesAt(notices, now) : [];
  if (!shown.length) return null;
  const locale = getLocale();
  return (
    <div className="no-print">
      {shown.map((n) => (
        <Alert key={n.id} tone={n.tone === 'WARNING' ? 'warning' : 'info'} title={heading(n)}>
          {/* Albanian where the reader's language was not written: marked for screen readers. */}
          <span lang={n.locale === locale ? undefined : n.locale}>{n.text}</span>
          {!n.upcoming && n.endsAt && (
            <span className="muted">
              {' '}
              ({t('until {date}', { date: formatDateTime(n.endsAt) })})
            </span>
          )}
        </Alert>
      ))}
    </div>
  );
}
