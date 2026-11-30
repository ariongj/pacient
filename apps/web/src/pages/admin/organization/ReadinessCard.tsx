import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  percentText,
  readinessDetail,
  readinessStepLabel,
  useOrganizationReadiness,
  type Readiness,
  type ReadinessStepKey,
} from '../../../api/changerequests';
import type { OrganizationDetail } from '../../../api/subscriptions';
import { Badge, Card, QueryView } from '../../../components/ui';
import { formatDate, formatDateTime } from '../../../format';
import { t } from '../../../i18n';
import { legalKindLabel } from '../platform/labels';
import type { LegalKind } from '../../../api/platform';

/**
 * The readiness steps as a list: each with whether and when it was done and what is still
 * missing; `links` adds where a step is done (the director's "Getting started"). Shared by the
 * facility page and the director's dashboard, which show the same steps.
 */
export function ReadinessSteps({
  readiness,
  links = {},
}: {
  readiness: Readiness;
  links?: Partial<Record<ReadinessStepKey, { to: string; label: string }>>;
}) {
  return (
    <ol className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: '0.5rem' }}>
      {readiness.steps.map((s) => {
        const detail = readinessDetail(s, (kind) => legalKindLabel(kind as LegalKind));
        const link = !s.done ? links[s.key] : undefined;
        return (
          <li key={s.key} style={{ display: 'flex', gap: '0.5rem', alignItems: 'baseline' }}>
            <span aria-hidden="true" style={{ minWidth: '1.2em' }}>
              {s.done ? '✓' : '○'}
            </span>
            <div>
              <strong>{readinessStepLabel(s.key)}</strong>{' '}
              <span className="sr-only">
                {s.done ? t('Done|readiness step') : t('Not done yet|readiness step')}
              </span>
              {s.date && (
                <span className="muted">
                  {' '}
                  ·{' '}
                  {s.key === 'STAFF_SIGN_IN'
                    ? t('Last staff sign-in {date}', { date: formatDateTime(s.date) })
                    : formatDate(s.date)}
                </span>
              )}
              {detail && <div className="muted">{detail}</div>}
              {link && (
                <div>
                  <Link to={link.to}>{link.label}</Link>
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** "Ready" or "80 % ready", as a badge. */
export function ReadinessBadge({ percent }: { percent: number }) {
  return percent >= 100 ? (
    <Badge tone="success">{t('Ready|readiness')}</Badge>
  ) : (
    <Badge tone={percent < 50 ? 'danger' : 'warning'}>
      {t('{percent} ready|readiness', { percent: percentText(percent) })}
    </Badge>
  );
}

/**
 * Facility page (admin): readiness of the customer – each step with whether and when it was done
 * (director invited, activated, two-step sign-in on; billing details; agreements; staff invited
 * and active; a recent staff sign-in), from operational counts only, never clinical data. Fetches
 * its own data; it sits in the page's stack. Round 3, builder C1.
 */
export function ReadinessCard({ detail }: { detail: OrganizationDetail }) {
  const query = useOrganizationReadiness(detail.facility.id);
  const ref = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  // The overview's "Trial ending, not ready" links here (#readiness).
  useEffect(() => {
    if (hash === '#readiness' && query.data) ref.current?.scrollIntoView({ block: 'start' });
  }, [hash, query.data]);
  return (
    <section id="readiness" ref={ref} aria-label={t('Readiness')}>
      <Card
        title={t('Readiness')}
        actions={query.data ? <ReadinessBadge percent={query.data.percent} /> : undefined}
      >
        <p className="muted" style={{ marginTop: 0 }}>
          {query.data && !query.data.customer
            ? t(
                'From accounts only: billing details and agreements are asked of customers. Never from clinical data, and it never blocks anything.',
              )
            : t(
                'From accounts and the contract only, never from clinical data. It never blocks anything; the facility’s directors see the same steps under “Getting started”.',
              )}
        </p>
        <QueryView query={query}>{(r) => <ReadinessSteps readiness={r} />}</QueryView>
      </Card>
    </section>
  );
}
