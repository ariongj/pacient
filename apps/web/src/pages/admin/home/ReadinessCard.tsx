import { Link } from 'react-router-dom';
import {
  percentText,
  readinessStepLabel,
  useTrialsEndingNotReady,
} from '../../../api/changerequests';
import { Badge, Card, Table } from '../../../components/ui';
import { formatDate } from '../../../format';
import { t } from '../../../i18n';

/**
 * Platform overview (AdminHome): "Trial ending, not ready" – facilities whose trial ends within 14
 * days while their readiness is below 100 %. Fetches its own data and renders nothing when there
 * is none; it sits between other cards of the page, so give it its own bottom margin.
 * Round 3, builder C1.
 */
export function ReadinessCard() {
  const query = useTrialsEndingNotReady();
  const items = query.data ?? [];
  if (!items.length) return null;
  return (
    <div style={{ marginBottom: '1rem' }}>
      <Card title={t('Trial ending, not ready')}>
        <p className="muted" style={{ marginTop: 0 }}>
          {t(
            'Trials that end within 14 days while the facility has not finished getting started. Readiness counts accounts and the contract only; it never blocks anything.',
          )}
        </p>
        <Table caption={t('Trial ending, not ready')}>
          <thead>
            <tr>
              <th scope="col">{t('Facility')}</th>
              <th scope="col">{t('Trial ends')}</th>
              <th scope="col">{t('Readiness')}</th>
              <th scope="col">{t('Still open')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.facilityId}>
                <td>
                  <Link to={`/admin/organizations/${i.facilityId}#readiness`}>
                    {i.facilityName}
                  </Link>
                  <div className="muted">{i.facilityCode}</div>
                </td>
                <td>
                  {formatDate(i.trialEndsAt)}
                  {i.cancelAtPeriodEnd && (
                    <div className="muted">{t('Ends on this date (cancelled)')}</div>
                  )}
                </td>
                <td>
                  <Badge tone={i.readinessPercent < 50 ? 'danger' : 'warning'}>
                    {percentText(i.readinessPercent)}
                  </Badge>
                </td>
                <td>{i.open.map(readinessStepLabel).join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
