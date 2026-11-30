import { useId, useState, type FormEvent } from 'react';
import {
  useAdminNotices,
  usePublishNotice,
  useWithdrawNotice,
  type AdminNotice,
  type AdminNotices,
} from '../../../api/notices';
import type { NoticeKind, NoticeTone } from '../../../api/platform';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorAlert,
  formValues,
  PageHeader,
  Pagination,
  QueryView,
  SelectField,
  Table,
  TextAreaField,
  TextField,
} from '../../../components/ui';
import { formatDateTime } from '../../../format';
import { t, tn } from '../../../i18n';

const KIND_LABEL: Record<NoticeKind, () => string> = {
  INFO: () => t('Information'),
  MAINTENANCE: () => t('Planned maintenance'),
  INCIDENT: () => t('Incident'),
};
const TONE_LABEL: Record<NoticeTone, () => string> = {
  INFO: () => t('Information'),
  WARNING: () => t('Warning'),
};
/** As the API defaults it: a warning for maintenance and incidents. */
const defaultTone = (kind: NoticeKind): NoticeTone => (kind === 'INFO' ? 'INFO' : 'WARNING');
const TEXT_MAX = 300;

/** A datetime-local value (the browser's time zone) as an ISO time, or undefined when empty. */
const fromLocalInput = (v: string | undefined) => (v ? new Date(v).toISOString() : undefined);

/**
 * Notices (/admin/notices, Platform): publish a notice or a maintenance window (kind, tone, start,
 * end, texts in Albanian – required – Serbian and English; optionally e-mail the directors and the
 * Ministry), see the current, upcoming and past ones, and withdraw one. Round 3, builder C2.
 *
 * A published notice is never edited: what users were told stays on record. A correction is a
 * withdrawal and a new notice.
 */
export function NoticesPage() {
  const [page, setPage] = useState(1);
  const notices = useAdminNotices(page);
  const [withdrawing, setWithdrawing] = useState<AdminNotice | null>(null);
  return (
    <>
      <PageHeader
        title={t('Notices')}
        subtitle={t(
          'Information, maintenance windows and incidents for every user – at the top of every page, on the sign-in page and on the public pages.',
        )}
      />
      <PublishCard />
      <QueryView query={notices}>
        {(n) => (
          <>
            <NoticeList
              title={t('Showing now')}
              empty={t('No notice is showing.')}
              items={n.current}
              onWithdraw={setWithdrawing}
            />
            <NoticeList
              title={t('Starting later')}
              empty={t('No notice is planned.')}
              items={n.upcoming}
              onWithdraw={setWithdrawing}
            />
            <PastNotices past={n.past} onPage={setPage} />
          </>
        )}
      </QueryView>
      {withdrawing && <WithdrawDialog notice={withdrawing} onClose={() => setWithdrawing(null)} />}
    </>
  );
}

function PublishCard() {
  const publish = usePublishNotice();
  const [kind, setKind] = useState<NoticeKind>('INFO');
  const [tone, setTone] = useState<NoticeTone>('INFO');
  const [told, setTold] = useState<number | null>(null);
  const emailHint = useId();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTold(null);
    const form = e.currentTarget;
    const v = formValues(form);
    publish.mutate(
      {
        kind,
        tone,
        textSq: v.textSq ?? '',
        textSr: v.textSr || null,
        textEn: v.textEn || null,
        startsAt: fromLocalInput(v.startsAt),
        endsAt: fromLocalInput(v.endsAt) ?? null,
        notifyByEmail: v.notifyByEmail === 'yes',
      },
      {
        onSuccess: (notice) => {
          form.reset();
          setKind('INFO');
          setTone('INFO');
          setTold(notice.recipients);
        },
      },
    );
  }

  return (
    <Card title={t('Publish a notice')}>
      <form onSubmit={onSubmit} className="stack" style={{ gap: '0.25rem' }}>
        <div className="form-grid">
          <SelectField
            label={t('Kind of notice')}
            name="kind"
            value={kind}
            onChange={(e) => {
              const next = e.target.value as NoticeKind;
              setKind(next);
              setTone(defaultTone(next));
            }}
            options={(['INFO', 'MAINTENANCE', 'INCIDENT'] as const).map((k) => ({
              value: k,
              label: KIND_LABEL[k](),
            }))}
          />
          <SelectField
            label={t('Shown as')}
            name="tone"
            value={tone}
            onChange={(e) => setTone(e.target.value as NoticeTone)}
            options={(['INFO', 'WARNING'] as const).map((k) => ({
              value: k,
              label: TONE_LABEL[k](),
            }))}
          />
          <TextField
            label={t('Starts at')}
            name="startsAt"
            type="datetime-local"
            hint={t('Leave empty to show it now.')}
          />
          <TextField
            label={t('Ends at')}
            name="endsAt"
            type="datetime-local"
            hint={t('Leave empty to show it until you withdraw it.')}
          />
        </div>
        {kind === 'MAINTENANCE' && (
          <Alert tone="info">
            {t(
              'An announced maintenance window is the moment for facilities to follow their downtime procedures: publish it at least a day ahead, with its start and end, and tell the directors by e-mail.',
            )}
          </Alert>
        )}
        <TextAreaField
          label={t('Text in Albanian')}
          name="textSq"
          lang="sq"
          required
          maxLength={TEXT_MAX}
          rows={2}
          hint={t('Required. Shown to everyone whose language has no text of its own.')}
        />
        <TextAreaField
          label={t('Text in Serbian')}
          name="textSr"
          lang="sr"
          maxLength={TEXT_MAX}
          rows={2}
          hint={t('Optional: without it, readers in Serbian see the Albanian text.')}
        />
        <TextAreaField
          label={t('Text in English')}
          name="textEn"
          lang="en"
          maxLength={TEXT_MAX}
          rows={2}
          hint={t('Optional: without it, readers in English see the Albanian text.')}
        />
        <label className="checkbox" style={{ margin: '0.5rem 0 0' }}>
          <input type="checkbox" name="notifyByEmail" value="yes" aria-describedby={emailHint} />
          {t('Also tell the directors and the Ministry by e-mail')}
        </label>
        <small id={emailHint} className="muted">
          {t(
            'An important notification in each person’s language, in the app and by e-mail. For maintenance, a reminder follows an hour before it starts.',
          )}
        </small>
        <ErrorAlert error={publish.error} />
        {told !== null && (
          <Alert tone="success" title={t('Notice published')}>
            {told > 0 &&
              tn(
                told,
                '{count} director or Ministry account was told.',
                '{count} director and Ministry accounts were told.',
              )}
          </Alert>
        )}
        <div className="form-actions">
          <Button type="submit" loading={publish.isPending}>
            {t('Publish')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** "From … to …", or open-ended. */
function windowText(n: AdminNotice) {
  return n.endsAt
    ? t('From {start} to {end}', {
        start: formatDateTime(n.startsAt),
        end: formatDateTime(n.endsAt),
      })
    : t('From {start}, until it is withdrawn', { start: formatDateTime(n.startsAt) });
}

function NoticeTexts({ n, id }: { n: AdminNotice; id?: string }) {
  const rows: [string, string, string | null][] = [
    ['sq', t('Albanian'), n.textSq],
    ['sr', t('Serbian'), n.textSr],
    ['en', t('English'), n.textEn],
  ];
  return (
    <dl className="dl" id={id}>
      {rows.map(([lang, label, text]) => (
        <div key={lang}>
          <dt>{label}</dt>
          <dd lang={text ? lang : undefined}>
            {text ?? <span className="muted">{t('Not written: the Albanian text is shown')}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function NoticeList({
  title,
  empty,
  items,
  onWithdraw,
}: {
  title: string;
  empty: string;
  items: AdminNotice[];
  onWithdraw: (n: AdminNotice) => void;
}) {
  return (
    <Card title={title}>
      {items.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {items.map((n) => (
            <NoticeItem key={n.id} n={n} onWithdraw={onWithdraw} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function NoticeItem({ n, onWithdraw }: { n: AdminNotice; onWithdraw: (n: AdminNotice) => void }) {
  const textsId = useId();
  return (
    <li style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
      <div className="row-between">
        <span>
          <Badge tone={n.tone === 'WARNING' ? 'warning' : 'info'}>{KIND_LABEL[n.kind]()}</Badge>{' '}
          <strong>{windowText(n)}</strong>
        </span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onWithdraw(n)}
          aria-describedby={textsId}
        >
          {t('Withdraw')}
        </Button>
      </div>
      <NoticeTexts n={n} id={textsId} />
      <p className="muted" style={{ margin: 0 }}>
        {/* Without an author: the notice copied from the operator settings of earlier versions. */}
        {n.createdByName
          ? t('Published by {name} on {date}', {
              name: n.createdByName,
              date: formatDateTime(n.createdAt),
            })
          : t('Copied from the operator settings on {date}', {
              date: formatDateTime(n.createdAt),
            })}
        {n.notifyByEmail && <> · {t('Directors and the Ministry were told by e-mail')}</>}
        {n.reminderSentAt && (
          <> · {t('Reminder sent on {date}', { date: formatDateTime(n.reminderSentAt) })}</>
        )}
      </p>
    </li>
  );
}

function PastNotices({
  past,
  onPage,
}: {
  past: AdminNotices['past'];
  onPage: (p: number) => void;
}) {
  return (
    <Card title={t('Past notices')}>
      {past.items.length === 0 ? (
        <EmptyState title={t('No past notices yet')} />
      ) : (
        <>
          <Table caption={t('Past notices')}>
            <thead>
              <tr>
                <th scope="col">{t('Kind')}</th>
                <th scope="col">{t('Text')}</th>
                <th scope="col">{t('When')}</th>
                <th scope="col">{t('Outcome')}</th>
              </tr>
            </thead>
            <tbody>
              {past.items.map((n) => (
                <tr key={n.id}>
                  <td>{KIND_LABEL[n.kind]()}</td>
                  <td lang="sq">{n.textSq}</td>
                  <td>{windowText(n)}</td>
                  <td>
                    {n.withdrawnAt
                      ? t('Withdrawn by {name} on {date}', {
                          name: n.withdrawnByName ?? '—',
                          date: formatDateTime(n.withdrawnAt),
                        })
                      : t('Ended')}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={past.page} totalPages={past.totalPages} onChange={onPage} />
        </>
      )}
    </Card>
  );
}

function WithdrawDialog({ notice, onClose }: { notice: AdminNotice; onClose: () => void }) {
  const withdraw = useWithdrawNotice();
  return (
    <Dialog open onClose={onClose} title={t('Withdraw this notice?')}>
      <p lang="sq">{notice.textSq}</p>
      <p className="muted">
        {t(
          'It disappears at once for everyone, and no reminder is sent. A published notice cannot be changed: to correct it, withdraw it and publish a new one.',
        )}
      </p>
      <ErrorAlert error={withdraw.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onClose}>
          {t('Cancel')}
        </Button>
        <Button
          variant="danger"
          loading={withdraw.isPending}
          onClick={() => withdraw.mutate(notice.id, { onSuccess: onClose })}
        >
          {t('Withdraw')}
        </Button>
      </div>
    </Dialog>
  );
}
