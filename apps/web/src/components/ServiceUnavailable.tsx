import { useServiceStatus } from '../api/notices';
import { formatDateTime } from '../format';
import { t } from '../i18n';
import { Alert, Button } from './ui';

/**
 * Shown on the sign-in page when the API cannot be reached: the service is unavailable, with the
 * operator's message and its time from status.json when one was published with the web app
 * (deploy/status.json). The web app is served on its own, so this page still loads while the
 * API is down. The message is the operator's plain text; it is shown as it is.
 */
export function ServiceUnavailable({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  const status = useServiceStatus(true);
  const s = status.data;
  return (
    <Alert tone="danger" title={t('The service is unavailable')}>
      {s?.message ? (
        <p style={{ margin: '0.25rem 0' }}>{s.message}</p>
      ) : (
        <p style={{ margin: '0.25rem 0' }}>
          {t('Pacient cannot be reached at the moment. Try again in a few minutes.')}
        </p>
      )}
      {s?.updatedAt && (
        <p className="muted" style={{ margin: '0.25rem 0' }}>
          {t('Status of {date}', { date: formatDateTime(s.updatedAt.toISOString()) })}
        </p>
      )}
      <p className="muted" style={{ margin: '0.25rem 0' }}>
        {t('Health facilities follow their downtime procedures meanwhile.')}
      </p>
      <Button variant="secondary" size="sm" onClick={onRetry} loading={retrying}>
        {t('Try again')}
      </Button>
    </Alert>
  );
}
