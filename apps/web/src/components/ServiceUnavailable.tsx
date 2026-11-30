import { useServiceStatus } from '../api/notices';
import { formatDateTime } from '../format';
import { getLocale, t } from '../i18n';
import { Alert, Button } from './ui';

/**
 * Shown on the sign-in page when the API cannot be reached: the service is unavailable, with the
 * operator's message and its time from status.json when one was published with the web app
 * (deploy/status.json). The web app is served on its own, so this page still loads while the
 * API is down. The message is the operator's plain text; it is shown as it is, marked as Albanian
 * where it falls back to the Albanian text.
 *
 * "Try again" asks the page to check the API again (onRetry) and reads status.json again too: the
 * operator may have published a new message in the meantime.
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
  const lang = s?.messageLocale && s.messageLocale !== getLocale() ? s.messageLocale : undefined;
  return (
    <Alert tone="danger" title={t('The service is unavailable')}>
      {s?.message ? (
        <p style={{ margin: '0.25rem 0' }} lang={lang}>
          {s.message}
        </p>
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
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          void status.refetch();
          onRetry();
        }}
        loading={retrying || status.isFetching}
      >
        {t('Try again')}
      </Button>
    </Alert>
  );
}
