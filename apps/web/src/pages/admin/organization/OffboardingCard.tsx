import { useState, type FormEvent, type ReactNode } from 'react';
import { formatBytes } from '../../../api/documents';
import {
  blockerLabel,
  dayText,
  exportStatusLabel,
  isScheduled,
  NOTE_MAX,
  OPEN_STATUSES,
  statusLabel,
  STATUS_TONE,
  useCloseOffboarding,
  useFacilityOffboarding,
  useOperatorWithdraw,
  useScheduleEnd,
  type AdminOffboarding,
} from '../../../api/offboarding';
import type { OrganizationDetail } from '../../../api/subscriptions';
import {
  Alert,
  Badge,
  Button,
  Card,
  DefinitionList,
  Dialog,
  ErrorAlert,
  TextAreaField,
  TextField,
} from '../../../components/ui';
import { formatDate, formatDateTime } from '../../../format';
import { t } from '../../../i18n';
import { NO_PATIENT_INFO, patientNumberProblem } from '../../requests/parts';

/**
 * Facility page (admin): the facility's offboarding – schedule it with the agreed end date (or
 * move it), withdraw it when the facility stays, see the export's status, size and hash (never its
 * file, key or link), and close it once the date has passed and a director confirmed; closing asks
 * for the password again (the shared ReauthDialog). Fetches its own data and renders nothing when
 * the facility has never asked to leave; it is the first card of the page's stack. Round 3, C4.
 */
export function OffboardingCard({ detail }: { detail: OrganizationDetail }) {
  const query = useFacilityOffboarding(detail.facility.id);
  const [action, setAction] = useState<'schedule' | 'withdraw' | 'close' | null>(null);
  /** The request withdrawn here just now: shown once more, with what is left to do. */
  const [withdrawnId, setWithdrawnId] = useState<string | null>(null);
  const o = query.data?.current;
  if (!o) return null;
  const open = OPEN_STATUSES.includes(o.status);
  const justWithdrawn = o.status === 'WITHDRAWN' && o.id === withdrawnId;
  // A request withdrawn or closed long ago is history, not news: shown only while it is open, or
  // when it closed the facility.
  if (!open && o.status !== 'CLOSED' && !justWithdrawn) return null;
  const done = () => setAction(null);
  const canClose = open && o.closeBlockers.length === 0;
  return (
    <Card
      title={t('Ending the service')}
      actions={
        open && (
          <>
            <Button variant="secondary" onClick={() => setAction('schedule')}>
              {o.agreedEndAt ? t('Change the agreed end date') : t('Schedule the end')}
            </Button>
            <Button variant="ghost" onClick={() => setAction('withdraw')}>
              {t('Withdraw: the facility stays')}
            </Button>
            {canClose && (
              <Button variant="danger" onClick={() => setAction('close')}>
                {t('Close the facility’s accounts')}
              </Button>
            )}
          </>
        )
      }
    >
      {justWithdrawn ? (
        <Alert tone="success" title={t('The request to end the service is withdrawn.')}>
          {t(
            'The facility goes on as before and its directors are told. If its subscription was cancelled for the end of the service, reactivate it below.',
          )}
        </Alert>
      ) : (
        <OffboardingDetails o={o} />
      )}
      <Dialog
        open={action === 'schedule'}
        onClose={done}
        title={o.agreedEndAt ? t('Change the agreed end date') : t('Schedule the end')}
      >
        <ScheduleForm o={o} onDone={done} />
      </Dialog>
      <Dialog open={action === 'withdraw'} onClose={done} title={t('Withdraw: the facility stays')}>
        <WithdrawForm
          o={o}
          onDone={done}
          onWithdrawn={() => {
            setWithdrawnId(o.id);
            done();
          }}
        />
      </Dialog>
      <Dialog open={action === 'close'} onClose={done} title={t('Close the facility’s accounts')}>
        <CloseForm o={o} onDone={done} />
      </Dialog>
    </Card>
  );
}

function OffboardingDetails({ o }: { o: AdminOffboarding }) {
  const e = o.export;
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
    [t('Agreed end date'), dayText(o.agreedEndAt)],
  ];
  if (o.notes) items.push([t('Note to the facility'), o.notes]);
  items.push([
    t('Export'),
    <>
      {exportStatusLabel(e.status)}
      {e.status === 'READY' && (
        <div className="muted">
          {[
            e.sizeBytes !== null ? formatBytes(e.sizeBytes) : null,
            t('prepared {date}', { date: formatDateTime(e.finishedAt) }),
            e.downloadedAt
              ? t('downloaded {date}', { date: formatDateTime(e.downloadedAt) })
              : t('not downloaded yet'),
            e.onServer ? null : t('deleted from the server'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
    </>,
  ]);
  if (e.sha256) {
    items.push([
      t('SHA-256 of the export'),
      <code key="h" style={{ wordBreak: 'break-all' }}>
        {e.sha256}
      </code>,
    ]);
  }
  items.push([
    t('Director’s confirmation'),
    o.directorConfirmedAt
      ? t('{date} by {name}', {
          date: formatDate(o.directorConfirmedAt),
          name: o.directorConfirmedByName ?? '—',
        })
      : t('Not yet'),
  ]);
  if (o.closedAt) {
    items.push([
      t('Closed'),
      t('{date} by {name}', { date: formatDate(o.closedAt), name: o.closedByName ?? '—' }),
    ]);
  }
  return (
    <div className="stack">
      {o.status === 'CLOSED' ? (
        <Alert tone="info" title={t('The facility has left the service.')}>
          {t(
            'Its staff accounts are disabled. Its patients’ records stay in the national record, visible to the patients and to the facilities that treat them.',
          )}
        </Alert>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          {t(
            'The export is encrypted to the facility’s own key: you see its status, size and hash, never its content. Nothing is restricted for the facility until you close it.',
          )}
        </p>
      )}
      <DefinitionList items={items} />
      {isScheduled(o.status) && o.closeBlockers.length > 0 && (
        <div>
          <strong>{t('Before it can be closed:')}</strong>
          <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.2rem' }}>
            {o.closeBlockers.map((b) => (
              <li key={b}>{blockerLabel(b)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ScheduleForm({ o, onDone }: { o: AdminOffboarding; onDone: () => void }) {
  const schedule = useScheduleEnd();
  const [date, setDate] = useState(o.agreedEndAt ?? o.wishedEndAt ?? '');
  const [note, setNote] = useState(o.notes ?? '');
  const problem = patientNumberProblem(note);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (problem) return;
    schedule.mutate(
      { id: o.id, body: { agreedEndAt: date, note: note.trim() } },
      { onSuccess: onDone },
    );
  }
  return (
    <form onSubmit={submit} className="stack">
      <p style={{ margin: 0 }}>
        {t(
          'The subscription is cancelled for that date unless it has ended or is cancelled already: as of that date when it has passed, at the end of the period when its last day is the date, otherwise automatically once the date has passed. The directors are told.',
        )}
      </p>
      {o.agreedEndAt && (
        <p style={{ margin: 0 }}>
          {t(
            'A later date withdraws the cancellation made for the earlier one, so the subscription renews until the new date. Once the subscription has ended for the earlier date, a later one needs a new subscription first.',
          )}
        </p>
      )}
      <TextField
        label={t('Agreed end date (last day of the service)')}
        name="agreedEndAt"
        type="date"
        required
        value={date}
        onChange={(e) => setDate(e.target.value)}
        hint={t('As in the contract.')}
      />
      <TextAreaField
        label={t('Note to the facility')}
        name="note"
        required
        minLength={5}
        maxLength={NOTE_MAX}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        hint={`${t('Shown to the facility’s directors and in the subscription’s history.')} ${NO_PATIENT_INFO()}`}
        error={problem}
      />
      <ErrorAlert error={schedule.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button type="submit" loading={schedule.isPending} disabled={Boolean(problem)}>
          {o.agreedEndAt ? t('Change the agreed end date') : t('Schedule the end')}
        </Button>
      </div>
    </form>
  );
}

function WithdrawForm({
  o,
  onDone,
  onWithdrawn,
}: {
  o: AdminOffboarding;
  onDone: () => void;
  onWithdrawn: () => void;
}) {
  const withdraw = useOperatorWithdraw();
  const [note, setNote] = useState('');
  const problem = patientNumberProblem(note);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (problem) return;
    withdraw.mutate({ id: o.id, body: { note: note.trim() } }, { onSuccess: onWithdrawn });
  }
  return (
    <form onSubmit={submit} className="stack">
      <p style={{ margin: 0 }}>
        {t(
          'When the facility stays after all (for example with a new agreement). Nothing changes for it; an export on the server is deleted. A subscription cancelled for the end stays cancelled until you reactivate it.',
        )}
      </p>
      <TextAreaField
        label={t('Note to the facility')}
        name="note"
        required
        minLength={5}
        maxLength={NOTE_MAX}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        hint={`${t('Recorded in the audit trail; the directors are told.')} ${NO_PATIENT_INFO()}`}
        error={problem}
      />
      <ErrorAlert error={withdraw.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button type="submit" loading={withdraw.isPending} disabled={Boolean(problem)}>
          {t('Withdraw: the facility stays')}
        </Button>
      </div>
    </form>
  );
}

function CloseForm({ o, onDone }: { o: AdminOffboarding; onDone: () => void }) {
  const close = useCloseOffboarding();
  const [checked, setChecked] = useState(false);
  const blocked = o.closeBlockers.length > 0;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (checked && !blocked) close.mutate({ id: o.id }, { onSuccess: onDone });
      }}
    >
      {blocked ? (
        <Alert tone="warning" title={t('It cannot be closed yet.')}>
          <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
            {o.closeBlockers.map((b) => (
              <li key={b}>{blockerLabel(b)}</li>
            ))}
          </ul>
        </Alert>
      ) : (
        <>
          <p style={{ margin: 0 }}>{t('Closing, at once and for good:')}</p>
          <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
            <li>{t('disables every staff account of the facility and ends their sessions;')}</li>
            <li>{t('switches off its laboratory connections;')}</li>
            <li>{t('marks the facility inactive and ends a subscription still running;')}</li>
            <li>{t('deletes the export from the server and tells the Ministry.')}</li>
          </ul>
          <Alert tone="info" title={t('Nothing clinical is changed or deleted.')}>
            {t(
              'Patients keep their accounts and their records stay in the national record, visible to them and to the facilities that treat them.',
            )}
          </Alert>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            {t('I have checked the contract and the director’s confirmation')}
          </label>
        </>
      )}
      <ErrorAlert error={close.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button
          type="submit"
          variant="danger"
          loading={close.isPending}
          disabled={blocked || !checked}
        >
          {t('Close the facility’s accounts')}
        </Button>
      </div>
    </form>
  );
}
