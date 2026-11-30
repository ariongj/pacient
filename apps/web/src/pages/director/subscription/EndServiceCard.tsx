import { Link } from 'react-router-dom';
import {
  dayText,
  exportStatusLabel,
  statusLabel,
  STATUS_TONE,
  useMyOffboarding,
} from '../../../api/offboarding';
import type { MySubscription } from '../../../api/subscriptions';
import { Badge, Card } from '../../../components/ui';
import { t } from '../../../i18n';

/**
 * Subscription and invoices (director): the way to "End the service" (/director/end-service) and,
 * while the facility is leaving, where it stands (requested, scheduled for the agreed date, export
 * ready). Shown with or without a subscription. Fetches its own data. Round 3, builder C4.
 */
export function EndServiceCard(_props: { data: MySubscription }) {
  const query = useMyOffboarding();
  const o = query.data?.current ?? null;
  return (
    <Card
      title={t('End the service')}
      actions={
        <Link to="/director/end-service">
          {o ? t('Open the request to end the service') : t('End the service')}
        </Link>
      }
    >
      {o ? (
        <p style={{ margin: 0 }}>
          <Badge tone={STATUS_TONE[o.status]}>{statusLabel(o.status)}</Badge>{' '}
          {o.agreedEndAt
            ? t('Agreed end of the service: {date}.', { date: dayText(o.agreedEndAt) })
            : t('The operator has not scheduled the end yet.')}{' '}
          {o.export.status !== 'NONE' &&
            t('Export: {status}.', { status: exportStatusLabel(o.export.status) })}
        </p>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          {t(
            'If your facility stops using Pacient, ask for the end of the service here. Patient records stay in the national record.',
          )}
        </p>
      )}
    </Card>
  );
}
