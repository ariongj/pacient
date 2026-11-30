import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  CHANGE_STATUS_TONE,
  changeKindLabel,
  changeStatusLabel,
  describeChange,
  useAskForChange,
  useMyChangeRequests,
  usePlanComparison,
  useWithdrawChange,
  type ChangeKind,
  type ChangeRequestInput,
  type ComparedPlan,
  type MyChangeRequest,
} from '../../../api/changerequests';
import { ApiError } from '../../../api/client';
import {
  formatMoney,
  inTrialWindow,
  seatsText,
  type MySubscription,
} from '../../../api/subscriptions';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  ErrorAlert,
  formValues,
  Card,
  QueryView,
  SelectField,
  Table,
  TextAreaField,
  TextField,
} from '../../../components/ui';
import { useUser } from '../../../auth/AuthContext';
import { formatDate, formatDateTime, formatNumber } from '../../../format';
import { t } from '../../../i18n';
import { NO_PATIENT_INFO, patientNumberProblem } from '../../requests/parts';

type Subscribed = MySubscription & {
  subscription: NonNullable<MySubscription['subscription']>;
};

/** The button of each kind, in the order they are offered. */
const ASK_LABELS: Record<ChangeKind, (s: Subscribed['subscription']) => string> = {
  SEATS: () => t('Request more seats'),
  PLAN: () => t('Change plan'),
  CYCLE: (s) =>
    (s.nextBillingCycle ?? s.billingCycle) === 'MONTHLY'
      ? t('Switch to yearly billing')
      : t('Switch to monthly billing'),
  CANCEL: () => t('Cancel at the end of the period'),
  REACTIVATE: () => t('Reactivate|change request'),
};

/**
 * The kinds a director can ask for now – the same rules the server applies when they ask: more
 * seats only with a seat limit, another plan only when one is offered, a new cycle only while the
 * subscription renews, cancelling only while it runs (not suspended, not already scheduled),
 * reactivating only when suspended or cancelled at the end of the period.
 */
function offered(data: Subscribed, plans: ComparedPlan[]): ChangeKind[] {
  const s = data.subscription;
  if (s.status === 'CANCELLED' || s.status === 'EXPIRED') return [];
  const kinds: ChangeKind[] = [];
  if (data.seatLimit !== null) kinds.push('SEATS');
  if (plans.some((p) => p.isActive && !p.current)) kinds.push('PLAN');
  if (!s.cancelAtPeriodEnd) kinds.push('CYCLE');
  if (s.status !== 'SUSPENDED' && !s.cancelAtPeriodEnd) kinds.push('CANCEL');
  if (s.status === 'SUSPENDED' || s.cancelAtPeriodEnd) kinds.push('REACTIVATE');
  return kinds;
}

/**
 * Subscription and invoices (director): "Request a change" – the plan comparison (active plans
 * with prices and seats, the current one marked) and one form per kind with a note: more seats,
 * another plan, yearly or monthly billing, cancelling at the end of the period, reactivating (only
 * when suspended or cancelled at the end of the period). One pending request per kind; a pending
 * one can be withdrawn. Shown under "Your plan" for a facility with a subscription; renders
 * nothing when there is nothing to offer. Round 3, builder C1.
 *
 * The staff page's seat-limit message links here with ?request=SEATS: the seats form opens.
 */
export function RequestChangeCard({ data }: { data: MySubscription }) {
  const plans = usePlanComparison(Boolean(data.subscription));
  const requests = useMyChangeRequests(Boolean(data.subscription));
  const [asking, setAsking] = useState<ChangeKind | null>(null);
  const [sent, setSent] = useState<ChangeKind | null>(null);
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const ref = useRef<HTMLElement>(null);
  const linked = params.get('request');

  const s = data.subscription;
  const kinds = s && plans.data ? offered(data as Subscribed, plans.data) : [];
  const pending = new Map(
    (requests.data ?? []).filter((r) => r.status === 'PENDING').map((r) => [r.kind, r]),
  );

  // A decision's notification links to #change-requests: bring the card into view once it is there.
  useEffect(() => {
    if (hash === '#change-requests' && requests.data)
      ref.current?.scrollIntoView({ block: 'start' });
  }, [hash, requests.data]);

  // Linked from the staff page (?request=SEATS): bring the card into view and open that form.
  useEffect(() => {
    if (!linked || !plans.data || !requests.data) return;
    ref.current?.scrollIntoView({ block: 'start' });
    const kind = linked as ChangeKind;
    if (kinds.includes(kind) && !pending.has(kind)) setAsking(kind);
    setParams(
      (p) => {
        p.delete('request');
        return p;
      },
      { replace: true },
    );
  }, [linked, plans.data, requests.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s) return null;
  const ended = s.status === 'CANCELLED' || s.status === 'EXPIRED';
  if (ended && !(requests.data ?? []).length) return null;
  const subscribed = data as Subscribed;

  return (
    <section id="change-requests" ref={ref} aria-label={t('Request a change')}>
      <Card title={t('Request a change')}>
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>
            {t(
              'The service operator decides on each request and you are notified of the decision. Nothing changes until then, and sign-in and clinical work are never affected.',
            )}
          </p>
          {sent && (
            <Alert tone="success" title={t('Your request was sent to the service operator.')}>
              {changeKindLabel(sent)}
            </Alert>
          )}
          <QueryView query={plans}>
            {(items) => <PlanComparison plans={items} data={subscribed} />}
          </QueryView>
          {kinds.length > 0 && (
            <div className="row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              {kinds.map((kind) => {
                const waiting = pending.has(kind);
                return (
                  <Button
                    key={kind}
                    variant={kind === 'CANCEL' ? 'ghost' : 'secondary'}
                    disabled={waiting}
                    aria-describedby={waiting ? `pending-${kind}` : undefined}
                    onClick={() => {
                      setSent(null);
                      setAsking(kind);
                    }}
                  >
                    {ASK_LABELS[kind](s)}
                  </Button>
                );
              })}
            </div>
          )}
          {[...pending.keys()].map((kind) => (
            <p key={kind} id={`pending-${kind}`} className="muted" style={{ margin: 0 }}>
              {t('{request}: waiting for the service operator. Withdraw it to ask again.', {
                request: changeKindLabel(kind),
              })}
            </p>
          ))}
          <QueryView query={requests}>
            {(items) => (items.length > 0 ? <RequestTable items={items} /> : null)}
          </QueryView>
        </div>
      </Card>
      <Dialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking ? ASK_LABELS[asking](s) : ''}
      >
        {asking && plans.data && (
          <AskForm
            kind={asking}
            data={subscribed}
            plans={plans.data}
            onDone={() => {
              setSent(asking);
              setAsking(null);
            }}
            onCancel={() => setAsking(null)}
          />
        )}
      </Dialog>
    </section>
  );
}

function PlanComparison({ plans, data }: { plans: ComparedPlan[]; data: Subscribed }) {
  if (!plans.length) return null;
  return (
    <Table caption={t('Plans to compare')}>
      <thead>
        <tr>
          <th scope="col">{t('Plan')}</th>
          <th scope="col">{t('Per month')}</th>
          <th scope="col">{t('Per year')}</th>
          <th scope="col">{t('Staff accounts')}</th>
        </tr>
      </thead>
      <tbody>
        {plans.map((p) => (
          <tr key={p.id} aria-current={p.current ? 'true' : undefined}>
            <th scope="row" style={{ fontWeight: 'normal' }}>
              <strong>{p.name}</strong> {p.current && <Badge tone="info">{t('Your plan')}</Badge>}
              {!p.isActive && <div className="muted">{t('No longer offered')}</div>}
              {p.description && <div className="muted">{p.description}</div>}
            </th>
            <td>{formatMoney(p.monthlyPriceCents, p.currency)}</td>
            <td>{formatMoney(p.yearlyPriceCents, p.currency)}</td>
            <td>
              {p.seatLimit === null ? t('No limit') : formatNumber(p.seatLimit)}
              {p.current && data.seatLimit !== p.seatLimit && (
                <div className="muted">
                  {t('Yours: {seats}', { seats: seatsText(data.seatsUsed, data.seatLimit) })}
                </div>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function RequestTable({ items }: { items: MyChangeRequest[] }) {
  const withdraw = useWithdrawChange();
  return (
    <>
      <ErrorAlert error={withdraw.error} />
      <Table caption={t('Your facility’s requests')}>
        <thead>
          <tr>
            <th scope="col">{t('Request')}</th>
            <th scope="col">{t('Status')}</th>
            <th scope="col">{t('Decision')}</th>
            <th scope="col">
              <span className="sr-only">{t('Actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id}>
              <td>
                <strong>{changeKindLabel(r.kind)}</strong>
                {describeChange(r) && <div>{describeChange(r)}</div>}
                <div className="muted">
                  {t('Asked by {name} on {date}', {
                    name: r.requestedBy.fullName,
                    date: formatDateTime(r.createdAt),
                  })}
                </div>
                {r.note && <div className="muted">“{r.note}”</div>}
              </td>
              <td>
                <Badge tone={CHANGE_STATUS_TONE[r.status]}>{changeStatusLabel(r.status)}</Badge>
              </td>
              <td>
                {r.decidedAt ? (
                  <>
                    {r.byOperator
                      ? t('The service operator, {date}', { date: formatDateTime(r.decidedAt) })
                      : t('Withdrawn by {name} on {date}', {
                          name: r.decidedBy?.fullName ?? '—',
                          date: formatDateTime(r.decidedAt),
                        })}
                    {r.decisionNote && <div className="muted">“{r.decisionNote}”</div>}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td>
                {r.status === 'PENDING' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={withdraw.isPending && withdraw.variables === r.id}
                    onClick={() => withdraw.mutate(r.id)}
                    aria-label={`${t('Withdraw')} – ${changeKindLabel(r.kind)}`}
                  >
                    {t('Withdraw')}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}

/** One form per kind, each with a note to the operator (a reason when cancelling). */
function AskForm({
  kind,
  data,
  plans,
  onDone,
  onCancel,
}: {
  kind: ChangeKind;
  data: Subscribed;
  plans: ComparedPlan[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const ask = useAskForChange();
  const [note, setNote] = useState('');
  const s = data.subscription;
  const upcoming = s.nextBillingCycle ?? s.billingCycle;
  const noteProblem = patientNumberProblem(note);
  const cancelling = kind === 'CANCEL';

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (noteProblem) return;
    const v = formValues(e.currentTarget);
    const text = v.note || null;
    const body: ChangeRequestInput =
      kind === 'SEATS'
        ? { kind, seats: Number(v.seats), note: text }
        : kind === 'PLAN'
          ? { kind, planId: v.planId ?? '', note: text }
          : kind === 'CYCLE'
            ? { kind, cycle: upcoming === 'MONTHLY' ? 'YEARLY' : 'MONTHLY', note: text }
            : kind === 'CANCEL'
              ? { kind, note: v.note ?? '' }
              : { kind, note: text };
    ask.mutate(body, { onSuccess: onDone });
  }

  let fields: ReactNode = null;
  if (kind === 'SEATS') {
    const min = (data.seatLimit ?? 0) + 1;
    fields = (
      <TextField
        label={t('Staff accounts in total')}
        name="seats"
        type="number"
        inputMode="numeric"
        min={min}
        max={100000}
        step={1}
        required
        defaultValue={String(min)}
        hint={t('Now: {seats}. Ask for the total number your facility needs.', {
          seats: seatsText(data.seatsUsed, data.seatLimit),
        })}
      />
    );
  } else if (kind === 'PLAN') {
    fields = (
      <SelectField
        label={t('Plan')}
        name="planId"
        required
        placeholder={t('Choose a plan')}
        options={plans
          .filter((p) => p.isActive && !p.current)
          .map((p) => ({
            value: p.id,
            label: `${p.name} – ${formatMoney(p.monthlyPriceCents, p.currency)} ${t('per month')}`,
          }))}
      />
    );
  } else if (kind === 'CYCLE') {
    fields = (
      <p style={{ margin: 0 }}>
        {inTrialWindow(s)
          ? upcoming === 'MONTHLY'
            ? t('During the trial the billing cycle changes at once to yearly.')
            : t('During the trial the billing cycle changes at once to monthly.')
          : upcoming === 'MONTHLY'
            ? t('From the renewal on {date} the subscription is billed yearly.', {
                date: formatDate(s.currentPeriodEnd),
              })
            : t('From the renewal on {date} the subscription is billed monthly.', {
                date: formatDate(s.currentPeriodEnd),
              })}{' '}
        {t('The price is the plan’s price for that cycle unless the operator agrees another.')}
      </p>
    );
  } else if (kind === 'CANCEL') {
    fields = (
      <Alert
        tone="info"
        title={t('The subscription ends on {date}.', {
          date: formatDate(
            s.status === 'TRIAL' ? (s.trialEndsAt ?? s.currentPeriodEnd) : s.currentPeriodEnd,
          ),
        })}
      >
        {t('Patient records and existing accounts stay available.')}
      </Alert>
    );
  } else {
    fields = (
      <p style={{ margin: 0 }}>
        {s.status === 'SUSPENDED'
          ? t('The service operator lifts the suspension: new staff accounts can be added again.')
          : t('The scheduled cancellation is withdrawn and the subscription continues.')}
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="stack">
      {fields}
      <TextAreaField
        label={cancelling ? t('Reason') : t('Note to the service operator')}
        name="note"
        required={cancelling}
        minLength={cancelling ? 5 : undefined}
        maxLength={1000}
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        hint={NO_PATIENT_INFO()}
        error={noteProblem}
      />
      <ErrorAlert error={ask.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button type="submit" loading={ask.isPending} variant={cancelling ? 'danger' : 'primary'}>
          {t('Send the request')}
        </Button>
      </div>
    </form>
  );
}

/**
 * The server's refusal when every seat is used (subscriptions.service.ts assertSeatAvailable; the
 * API test "the seat limit on staff invitations" holds it to this text).
 */
const SEATS_USED =
  'This facility has used all the staff accounts (seats) of its subscription. Disable an account or ask for more seats.';

/**
 * Under the staff invitation form's error: when the facility has used all its seats, a director
 * can ask for more from here – the link opens the seats form on the subscription page. Renders
 * nothing for any other error, and for anyone but a director (only directors ask).
 */
export function SeatsRequestLink({ error }: { error: unknown }) {
  const user = useUser();
  if (user.role !== 'DIRECTOR') return null;
  if (!(error instanceof ApiError) || error.status !== 409 || error.message !== SEATS_USED) {
    return null;
  }
  return (
    <p>
      <Link to="/director/subscription?request=SEATS#change-requests">
        {t('Request more seats')}
      </Link>
    </p>
  );
}
