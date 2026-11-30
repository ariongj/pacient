import { PageHeader } from '../../../components/ui';
import { t } from '../../../i18n';

/**
 * Notices (/admin/notices, Platform): publish a notice or a maintenance window (kind, tone, start,
 * end, texts in Albanian – required – Serbian and English; optionally e-mail the directors and the
 * Ministry), see the current, upcoming and past ones, and withdraw one. Round 3, builder C2.
 */
export function NoticesPage() {
  return <PageHeader title={t('Notices')} />;
}
