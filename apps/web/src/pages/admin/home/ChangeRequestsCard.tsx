import { Link } from 'react-router-dom';
import {
  changeKindLabel,
  describeChange,
  useChangeRequestQueue,
} from '../../../api/changerequests';
import { Card, Grid, Stat } from '../../../components/ui';
import { formatDateTime } from '../../../format';
import { t } from '../../../i18n';

/**
 * Platform overview (AdminHome): directors' pending change requests – how many, and the oldest,
 * with links to their facilities. Fetches its own data and renders nothing when none is pending;
 * it sits between other cards of the page, so give it its own bottom margin. Round 3, builder C1.
 */
export function ChangeRequestsCard() {
  const query = useChangeRequestQueue();
  const d = query.data;
  if (!d || d.pending === 0) return null;
  const oldest = d.items[0];
  return (
    <div style={{ marginBottom: '1rem' }}>
      <Card title={t('Change requests from directors')}>
        <Grid min={160}>
          <Stat label={t('Waiting for a decision')} value={d.pending} tone="info" />
          {oldest && (
            <Stat
              label={t('Oldest request')}
              value={formatDateTime(oldest.createdAt)}
              hint={oldest.facility.name}
            />
          )}
        </Grid>
        <ul
          className="stack"
          style={{ listStyle: 'none', padding: 0, margin: '0.75rem 0 0', gap: '0.5rem' }}
        >
          {d.items.slice(0, 5).map((r) => (
            <li key={r.id}>
              <Link to={`/admin/organizations/${r.facility.id}#change-requests`}>
                {r.facility.name}
              </Link>{' '}
              · <strong>{changeKindLabel(r.kind)}</strong>
              {describeChange(r) && <> · {describeChange(r)}</>}{' '}
              <span className="muted">· {formatDateTime(r.createdAt)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
