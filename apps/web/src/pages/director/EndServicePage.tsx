import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatBytes } from '../../api/documents';
import {
  dayText,
  downloadUrl,
  exportStatusLabel,
  isScheduled,
  openWorkLines,
  REASON_MAX,
  recipientProblem,
  statusLabel,
  STATUS_TONE,
  todayIso,
  useConfirmEnd,
  useDownloadLink,
  useMyOffboarding,
  useRequestEnd,
  useStartExport,
  useWithdrawEnd,
  type DirectorOffboarding,
  type MyOffboarding,
} from '../../api/offboarding';
import {
  Alert,
  Badge,
  Button,
  Card,
  DefinitionList,
  Dialog,
  ErrorAlert,
  PageHeader,
  QueryView,
  Table,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { ContactOperator } from '../../components/ContactOperator';
import { formatDate, formatDateTime } from '../../format';
import { t } from '../../i18n';
import { NO_PATIENT_INFO, patientNumberProblem } from '../requests/parts';

/**
 * "End the service" (/director/end-service, directors): ask for the end of the service (reason,
 * wished end date) and withdraw it while the operator has not scheduled it; once scheduled, start
 * the facility's export encrypted to its own age public key, download it with a single-use link,
 * and confirm "We have our data, close our accounts". The operator closes after the agreed date;
 * until then nothing is restricted. Patient records stay in the national record whatever happens
 * here. The password is asked again (the shared ReauthDialog) for the export, the link and the
 * confirmation. Round 3, builder C4.
 */
export function EndServicePage() {
  const query = useMyOffboarding();
  return (
    <>
      <PageHeader
        title={t('End the service')}
        subtitle={t(
          'Ending the service closes your facility’s staff accounts and its contract. Patient records stay in the national record, for the patients and for every facility that treats them.',
        )}
        actions={<Link to="/director/subscription">{t('Subscription and invoices')}</Link>}
      />
      <QueryView query={query}>
        {(d) => {
          const latest = d.past[0];
          return (
            <div className="stack">
              {d.current ? (
                <Current o={d.current} data={d} />
              ) : latest?.status === 'CLOSED' ? (
                <ClosedCard o={latest} />
              ) : (
                <RequestCard />
              )}
              {d.past.length > 0 && <PastCard items={d.past} />}
            </div>
          );
        }}
      </QueryView>
    </>
  );
}

/** The steps, as the director will go through them. */
function Steps() {
  return (
    <ol style={{ margin: 0, paddingLeft: '1.2rem' }}>
      <li>{t('You ask here, with the reason and the end date you wish.')}</li>
      <li>{t('The operator schedules the end with the date agreed in your contract.')}</li>
      <li>
        {t(
          'You export your patients’ records, encrypted to your facility’s own key, and download them.',
        )}
      </li>
      <li>{t('A director confirms: “We have our data, close our accounts”.')}</li>
      <li>
        {t(
          'After the agreed date the operator closes your staff accounts. Until then everything works as usual.',
        )}
      </li>
    </ol>
  );
}

function RequestCard() {
  const request = useRequestEnd();
  const [reason, setReason] = useState('');
  const [wished, setWished] = useState('');
  const problem = patientNumberProblem(reason);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (problem) return;
    request.mutate({ reason: reason.trim(), ...(wished ? { wishedEndAt: wished } : {}) });
  }
  return (
    <Card title={t('Ask to end the service')}>
      <div className="stack">
        <Steps />
        <form onSubmit={submit} className="stack">
          <TextAreaField
            label={t('Why does your facility leave the service?')}
            name="reason"
            required
            minLength={3}
            maxLength={REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            hint={NO_PATIENT_INFO()}
            error={problem}
          />
          <TextField
            label={t('Wished end date')}
            name="wishedEndAt"
            type="date"
            min={todayIso()}
            value={wished}
            onChange={(e) => setWished(e.target.value)}
            hint={t('Optional. The end date agreed in your contract applies.')}
          />
          <ErrorAlert error={request.error} />
          <div className="form-actions">
            <Button type="submit" loading={request.isPending} disabled={Boolean(problem)}>
              {t('Ask to end the service')}
            </Button>
          </div>
        </form>
      </div>
    </Card>
  );
}

function Current({ o, data }: { o: DirectorOffboarding; data: MyOffboarding }) {
  return (
    <>
      <RequestState o={o} />
      <ExportCard o={o} linkHours={data.linkHours} />
      <ConfirmCard o={o} data={data} />
    </>
  );
}

function RequestState({ o }: { o: DirectorOffboarding }) {
  const [withdrawing, setWithdrawing] = useState(false);
  // Once scheduled the end is agreed in the contract: only the operator withdraws it then.
  const canWithdraw = o.status === 'REQUESTED';
  const items: [string, ReactNode][] = [
    [
      t('Status'),
      <Badge key="s" tone={STATUS_TONE[o.status]}>
        {statusLabel(o.status)}
      </Badge>,
    ],
    [
      t('Requested'),
      t('{date} by {name}', { date: formatDate(o.requestedAt), name: o.requestedByName }),
    ],
    [t('Reason'), o.reason ?? '—'],
    [t('Wished end date'), dayText(o.wishedEndAt)],
    [
      t('Agreed end date'),
      o.agreedEndAt
        ? t('{date} (last day of the service)', { date: dayText(o.agreedEndAt) })
        : t('Not scheduled yet: the operator schedules it with the date in your contract.'),
    ],
  ];
  if (o.notes) items.push([t('Note from the operator'), o.notes]);
  return (
    <Card
      title={t('Your request to end the service')}
      actions={
        canWithdraw && (
          <Button variant="secondary" onClick={() => setWithdrawing(true)}>
            {t('Withdraw the request')}
          </Button>
        )
      }
    >
      <div className="stack">
        <DefinitionList items={items} />
        {!canWithdraw && (
          <p style={{ margin: 0 }}>
            {t(
              'The end of the service is scheduled with the date agreed in your contract. If your facility wants to stay, contact the operator.',
            )}
          </p>
        )}
        <div>
          <p className="muted" style={{ margin: 0 }}>
            {t(
              'Until the operator closes the accounts, sign-in and clinical work go on as usual. Questions about the contract go to the operator.',
            )}
          </p>
          <ContactOperator variant="inline" />
        </div>
      </div>
      <Dialog
        open={withdrawing}
        onClose={() => setWithdrawing(false)}
        title={t('Withdraw the request')}
      >
        <WithdrawForm o={o} onDone={() => setWithdrawing(false)} />
      </Dialog>
    </Card>
  );
}

function WithdrawForm({ o, onDone }: { o: DirectorOffboarding; onDone: () => void }) {
  const withdraw = useWithdrawEnd();
  const [reason, setReason] = useState('');
  const problem = patientNumberProblem(reason);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (problem) return;
    withdraw.mutate(
      { id: o.id, body: reason.trim() ? { reason: reason.trim() } : {} },
      { onSuccess: onDone },
    );
  }
  return (
    <form onSubmit={submit} className="stack">
      <p style={{ margin: 0 }}>
        {t(
          'Your facility keeps using the service as before. You can ask again later if it leaves after all.',
        )}
      </p>
      <TextAreaField
        label={t('Reason (optional)')}
        name="reason"
        minLength={3}
        maxLength={REASON_MAX}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        hint={NO_PATIENT_INFO()}
        error={problem}
      />
      <ErrorAlert error={withdraw.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button type="submit" loading={withdraw.isPending} disabled={Boolean(problem)}>
          {t('Withdraw the request')}
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ the export --------------- */

/** Checking and opening the export on the facility's computer (the age command-line tool). */
const OPEN_COMMANDS = [
  'sha256sum pacient-export-*.ndjson.age',
  'age -d -i facility-export-key.txt -o export.ndjson pacient-export-*.ndjson.age',
].join('\n');

function ExportCard({ o, linkHours }: { o: DirectorOffboarding; linkHours: number }) {
  const e = o.export;
  const scheduled = isScheduled(o.status);
  return (
    <Card title={t('Export of your facility’s data')}>
      <div className="stack">
        {/* Announces the export's progress (prepared → ready or failed) as the page refreshes. */}
        <p className="sr-only" role="status" aria-live="polite">
          {scheduled ? t('Export: {status}.', { status: exportStatusLabel(e.status) }) : ''}
        </p>
        <p style={{ margin: 0 }}>
          {t(
            'The export holds, for each patient whose primary facility is yours, the complete record in FHIR (Patient/$everything) and the list of their documents. It is encrypted to your facility’s age public key: only whoever holds the secret key can open it – not the operator.',
          )}
        </p>
        {!scheduled ? (
          <Alert tone="info" title={t('Possible once the operator has scheduled the end.')} />
        ) : e.status === 'RUNNING' ? (
          <Alert tone="info" title={t('The export is being prepared.')}>
            {t('This page updates by itself; the directors are also told when it is ready.')}
          </Alert>
        ) : e.status === 'READY' ? (
          <ReadyExport o={o} linkHours={linkHours} />
        ) : (
          <>
            {e.status === 'FAILED' && (
              <Alert tone="danger" title={t('The export failed.')}>
                {t('Start it again. If it fails again, contact the operator.')}
              </Alert>
            )}
            <StartExportForm o={o} />
          </>
        )}
      </div>
    </Card>
  );
}

function StartExportForm({ o, again }: { o: DirectorOffboarding; again?: boolean }) {
  const start = useStartExport();
  const [key, setKey] = useState(o.exportRecipient ?? '');
  const [checked, setChecked] = useState(false);
  const problem = recipientProblem(key);
  // A secret key is pointed out at once; anything else once the field is left or sent.
  const shown = /^\s*AGE-SECRET-KEY-/i.test(key) || checked ? problem : undefined;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setChecked(true);
    if (problem || !key.trim()) return;
    start.mutate({ id: o.id, body: { recipient: key.trim() } });
  }
  return (
    <form onSubmit={submit} className="stack" noValidate>
      <details>
        <summary>{t('How to make the facility’s key')}</summary>
        <p>
          {t(
            'On a secure computer of the facility, with the age tool installed, run the command below once. It prints the public key (age1…) to enter here; keep the file with the secret key safe and offline – without it the export cannot be opened.',
          )}
        </p>
        <pre>
          <code>age-keygen -o facility-export-key.txt</code>
        </pre>
      </details>
      <TextField
        label={t('The facility’s age public key')}
        name="recipient"
        required
        maxLength={100}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        placeholder="age1…"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        onBlur={() => {
          if (key.trim()) setChecked(true);
        }}
        error={shown ?? (checked && !key.trim() ? t('Enter the public key.') : undefined)}
        hint={
          again
            ? t(
                'The new export replaces the current one and its link. You may be asked for your password again.',
              )
            : t(
                'You may be asked for your password again: the export holds every patient’s record.',
              )
        }
      />
      <ErrorAlert error={start.error} />
      <div className="form-actions">
        <Button type="submit" loading={start.isPending}>
          {again ? t('Start a new export') : t('Start the export')}
        </Button>
      </div>
    </form>
  );
}

function ReadyExport({ o, linkHours }: { o: DirectorOffboarding; linkHours: number }) {
  const e = o.export;
  const link = useDownloadLink();
  const qc = useQueryClient();
  const [replacing, setReplacing] = useState(false);
  /** The link shown here was sent: it works once, so it is not offered again. */
  const [sent, setSent] = useState<string | null>(null);
  const url = link.data ? downloadUrl(link.data.path) : null;
  const used = url !== null && sent === url;
  useEffect(() => {
    if (!used) return;
    // The download is recorded once the server sends the file; show it shortly after.
    const timer = window.setTimeout(
      () => void qc.invalidateQueries({ queryKey: ['offboarding'] }),
      3000,
    );
    return () => window.clearTimeout(timer);
  }, [used, qc]);
  const items: [string, ReactNode][] = [
    [
      t('Status'),
      <Badge key="s" tone="success">
        {exportStatusLabel(e.status)}
      </Badge>,
    ],
    [t('Prepared'), formatDateTime(e.finishedAt)],
    [t('Size'), e.sizeBytes !== null ? formatBytes(e.sizeBytes) : '—'],
    [
      t('SHA-256 of the file'),
      <code key="h" style={{ wordBreak: 'break-all' }}>
        {e.sha256}
      </code>,
    ],
    [
      t('Encrypted to'),
      <code key="k" style={{ wordBreak: 'break-all' }}>
        {o.exportRecipient}
      </code>,
    ],
    [t('Downloaded'), e.downloadedAt ? formatDateTime(e.downloadedAt) : t('Not yet')],
  ];
  return (
    <div className="stack">
      <DefinitionList items={items} />
      {e.onServer ? (
        <>
          {e.deleteAfter && (
            <p className="muted" style={{ margin: 0 }}>
              {t(
                'The file is deleted from the server on {date}, 30 days after the first download.',
                {
                  date: formatDate(e.deleteAfter),
                },
              )}
            </p>
          )}
          {url && link.data ? (
            <Alert
              tone={used ? 'info' : 'success'}
              title={used ? t('The link was used.') : t('Download link')}
            >
              <div className="stack">
                {/*
                 * Only sending this form (POST) uses the link: a link checker or preview that
                 * fetches the address uses nothing. The browser saves the file as it arrives. The
                 * form stays in the page while it is sent; only its button is disabled after.
                 */}
                <form
                  method="post"
                  action={url}
                  onSubmit={() => window.setTimeout(() => setSent(url), 0)}
                  style={{ alignItems: 'flex-start' }}
                >
                  <Button type="submit" disabled={used}>
                    {t('Download the export')}
                  </Button>
                </form>
                {used ? (
                  <p style={{ margin: 0 }}>
                    {t(
                      'Check that the SHA-256 of the downloaded file is the one above. If the download broke off, make a new link.',
                    )}
                  </p>
                ) : (
                  <>
                    <TextField
                      label={t('The link, to download on another computer')}
                      name="download-link"
                      readOnly
                      value={url}
                      onFocus={(ev) => ev.currentTarget.select()}
                      hint={t(
                        'Opening it shows a page with a button: only the button downloads the file, so a link checker in an e-mail does not use it up.',
                      )}
                    />
                    <p style={{ margin: 0 }}>
                      {t(
                        'It works once, until {date}. Check the SHA-256 of the file after downloading.',
                        { date: formatDateTime(link.data.expiresAt) },
                      )}
                    </p>
                  </>
                )}
              </div>
            </Alert>
          ) : (
            <p style={{ margin: 0 }}>
              {o.linkExpiresAt
                ? t('A download link made earlier works until {date}; a new one replaces it.', {
                    date: formatDateTime(o.linkExpiresAt),
                  })
                : t('A download link works once, for {hours} hours.', { hours: linkHours })}
            </p>
          )}
          <ErrorAlert error={link.error} />
          <div className="form-actions">
            <Button loading={link.isPending} onClick={() => link.mutate(o.id)}>
              {t('Make a download link')}
            </Button>
            <Button
              variant="secondary"
              aria-expanded={replacing}
              onClick={() => setReplacing((v) => !v)}
            >
              {t('Start a new export')}
            </Button>
          </div>
          <details>
            <summary>{t('How to open the export')}</summary>
            <p>{t('On the computer with the facility’s secret key:')}</p>
            <pre>
              <code>{OPEN_COMMANDS}</code>
            </pre>
            <p>
              {t(
                'Each line is one JSON object: first a description, then each patient’s FHIR bundle followed by the list of their documents, and last the counts.',
              )}
            </p>
          </details>
        </>
      ) : (
        <>
          <Alert
            tone="info"
            title={t('The file was deleted from the server 30 days after it was downloaded.')}
          />
          <div className="form-actions">
            <Button
              variant="secondary"
              aria-expanded={replacing}
              onClick={() => setReplacing((v) => !v)}
            >
              {t('Start a new export')}
            </Button>
          </div>
        </>
      )}
      {replacing && <StartExportForm o={o} again />}
    </div>
  );
}

/* ------------------------------------------------------------------ confirming --------------- */

function ConfirmCard({ o, data }: { o: DirectorOffboarding; data: MyOffboarding }) {
  const confirm = useConfirmEnd();
  const [checked, setChecked] = useState(false);
  const scheduled = isScheduled(o.status);
  const work = data.openWork ? openWorkLines(data.openWork) : [];
  return (
    <Card title={t('Confirm: we have our data, close our accounts')}>
      <div className="stack">
        {work.length > 0 && (
          <Alert tone="warning" title={t('Still open at your facility')}>
            <ul style={{ margin: '0 0 0.5rem', paddingLeft: '1.2rem' }}>
              {work.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {t(
              'Move or finish this work before the end of the service: closing does not wait for it. Patients keep their records.',
            )}
          </Alert>
        )}
        {o.directorConfirmedAt ? (
          <Alert
            tone="success"
            title={t('Confirmed on {date} by {name}.', {
              date: formatDate(o.directorConfirmedAt),
              name: o.directorConfirmedByName ?? '—',
            })}
          >
            {o.agreedEndAt &&
              t('The operator closes the staff accounts after {date}.', {
                date: dayText(o.agreedEndAt),
              })}{' '}
            {t('Until then everything works as usual.')}
          </Alert>
        ) : !scheduled ? (
          <p className="muted" style={{ margin: 0 }}>
            {t('Possible once the operator has scheduled the end.')}
          </p>
        ) : (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (checked) confirm.mutate({ id: o.id });
            }}
          >
            {!o.export.downloadedAt && (
              <Alert tone="warning" title={t('You have not downloaded an export yet.')}>
                {t(
                  'Once the accounts are closed, your staff can no longer see the records in Pacient.',
                )}
              </Alert>
            )}
            <p style={{ margin: 0 }}>
              {t(
                'After the agreed end date the operator disables every staff account of your facility and ends their sessions. Patients’ accounts and records are not affected. The operator closes; nothing happens by itself.',
              )}
            </p>
            <label className="checkbox">
              <input
                type="checkbox"
                name="confirm"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
              />
              {t('We have our data, close our accounts')}
            </label>
            <ErrorAlert error={confirm.error} />
            <div className="form-actions">
              <Button
                type="submit"
                variant="danger"
                disabled={!checked}
                loading={confirm.isPending}
              >
                {t('Confirm')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ after closing ------------ */

function ClosedCard({ o }: { o: DirectorOffboarding }) {
  return (
    <Card title={t('The service has ended')}>
      <Alert
        tone="info"
        title={t('Your facility left the service on {date}.', {
          date: formatDate(o.closedAt),
        })}
      >
        {t(
          'Its staff accounts are disabled. Its patients’ records stay in the national record, visible to the patients and to the facilities that treat them.',
        )}
      </Alert>
      <ContactOperator variant="inline" />
    </Card>
  );
}

function PastCard({ items }: { items: DirectorOffboarding[] }) {
  return (
    <Card title={t('Earlier requests')}>
      <Table caption={t('Earlier requests')}>
        <thead>
          <tr>
            <th scope="col">{t('Requested')}</th>
            <th scope="col">{t('Status')}</th>
            <th scope="col">{t('Agreed end date')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((o) => (
            <tr key={o.id}>
              <td>{formatDate(o.requestedAt)}</td>
              <td>
                <Badge tone={STATUS_TONE[o.status]}>{statusLabel(o.status)}</Badge>
              </td>
              <td>{dayText(o.agreedEndAt)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}
