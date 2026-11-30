import { PageHeader } from '../../components/ui';
import { t } from '../../i18n';

/**
 * "End the service" (/director/end-service, directors): ask for the end of the service (reason,
 * wished end date) or withdraw it, start the facility's encrypted export with its age public key,
 * download it once, and confirm "We have our data, close our accounts". Patient records stay in
 * the national record whatever happens here. Round 3, builder C4.
 */
export function EndServicePage() {
  return <PageHeader title={t('End the service')} />;
}
