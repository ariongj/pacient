import { useMyReadiness, type ReadinessStepKey } from '../../../api/changerequests';
import { Card } from '../../../components/ui';
import { t } from '../../../i18n';
import { ReadinessBadge, ReadinessSteps } from '../../admin/organization/ReadinessCard';

/** Where each open step is done, from the director's side. */
const LINKS = (): Partial<Record<ReadinessStepKey, { to: string; label: string }>> => ({
  DIRECTOR_TWO_STEP: { to: '/account/security', label: t('Turn on two-step sign-in') },
  // Directors read the billing details; the operator enters them.
  BILLING_DETAILS: {
    to: '/operator-requests',
    label: t('Send the billing details to the service operator'),
  },
  AGREEMENTS: { to: '/director/subscription#agreements', label: t('Read and accept') },
  STAFF_ACTIVATED: { to: '/director/staff', label: t('Invite staff') },
  STAFF_SIGN_IN: { to: '/director/staff', label: t('See when staff last signed in') },
});

/**
 * Director dashboard: "Getting started" – the readiness steps of a new customer (directors
 * invited and activated with two-step sign-in, billing details, agreements, staff invited and
 * active, a recent staff sign-in…) with links to where each is done. Operational counts only.
 * Fetches its own data and renders nothing once every step is done; it is the first card of the
 * dashboard's stack. Round 3, builder C1.
 */
export function GettingStartedCard() {
  const query = useMyReadiness();
  const r = query.data;
  // Nothing while loading or on an error either: it is a checklist, never in the way.
  if (!r || r.complete) return null;
  return (
    <Card title={t('Getting started')} actions={<ReadinessBadge percent={r.percent} />}>
      <p className="muted" style={{ marginTop: 0 }}>
        {t(
          'What a facility does to start working in Pacient. This list disappears once every step is done; nothing is blocked meanwhile.',
        )}
      </p>
      <ReadinessSteps readiness={r} links={LINKS()} />
    </Card>
  );
}
