import { Link } from 'react-router-dom';
import { dayText, statusLabel, STATUS_TONE, useOffboardings } from '../../../api/offboarding';
import { Badge, Card, Grid, Stat, Table } from '../../../components/ui';
import { formatDate } from '../../../format';
import { t } from '../../../i18n';

const SHOWN = 10;

/**
 * Platform overview (AdminHome): facilities leaving the service – requests to schedule, and those
 * whose agreed end date has passed with a director's confirmation, ready to close. Fetches its own
 * data and renders nothing when there is none; it sits between other cards of the page, so it has
 * its own bottom margin. Round 3, builder C4.
 */
export function OffboardingCard() {
  const query = useOffboardings('open');
  const d = query.data;
  if (!d || d.items.length === 0) return null;
  return (
    <div style={{ marginBottom: '1rem' }}>
      <Card title={t('Facilities leaving the service')}>
        <Grid min={160}>
          <Stat
            label={t('To schedule')}
            value={d.counts.requested}
            tone={d.counts.requested > 0 ? 'warning' : undefined}
          />
          <Stat label={t('Scheduled|offboarding')} value={d.counts.scheduled} />
          <Stat
            label={t('Ready to close')}
            value={d.counts.readyToClose}
            tone={d.counts.readyToClose > 0 ? 'info' : undefined}
          />
        </Grid>
        <Table caption={t('Facilities leaving the service')}>
          <thead>
            <tr>
              <th scope="col">{t('Facility')}</th>
              <th scope="col">{t('Status')}</th>
              <th scope="col">{t('Requested')}</th>
              <th scope="col">{t('Agreed end date')}</th>
            </tr>
          </thead>
          <tbody>
            {d.items.slice(0, SHOWN).map((o) => (
              <tr key={o.id}>
                <td>
                  <Link to={`/admin/organizations/${o.facilityId}`}>{o.facilityName}</Link>
                </td>
                <td>
                  <Badge tone={STATUS_TONE[o.status]}>{statusLabel(o.status)}</Badge>{' '}
                  {o.closeBlockers.length === 0 && <Badge tone="info">{t('Ready to close')}</Badge>}
                </td>
                <td>{formatDate(o.requestedAt)}</td>
                <td>{dayText(o.agreedEndAt)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        {d.items.length > SHOWN && (
          <p className="muted">{t('and {count} more', { count: d.items.length - SHOWN })}</p>
        )}
      </Card>
    </div>
  );
}
