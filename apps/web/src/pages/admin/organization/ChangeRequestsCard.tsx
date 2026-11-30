import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  CHANGE_STATUS_TONE,
  changeKindLabel,
  changeStatusLabel,
  decisionNoteText,
  describeChange,
  useChangeRequestQueue,
  useDecideChange,
  type AdminChangeRequest,
} from '../../../api/changerequests';
import type { OrganizationDetail } from '../../../api/subscriptions';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  ErrorAlert,
  formValues,
  Table,
  TextAreaField,
} from '../../../components/ui';
import { formatDateTime, formatNumber } from '../../../format';
import { t } from '../../../i18n';

type Decision = { request: AdminChangeRequest; decision: 'approve' | 'decline' };

/** What approving applies, in the administrator's words. */
function approvalText(r: AdminChangeRequest) {
  switch (r.kind) {
    case 'SEATS':
      return t('The number of staff accounts changes now; the price stays as agreed.');
    case 'PLAN':
      return t(
        'The plan changes now, with its catalogue price and seat limit; seats bought for the current plan no longer apply.',
      );
    case 'CYCLE':
      return t(
        'The new billing cycle starts with the renewal (during a trial, at once), at the plan’s price for that cycle.',
      );
    case 'CANCEL':
      return t(
        'The subscription is cancelled at the end of the period. The director’s note is the reason in the history unless you write one.',
      );
    case 'REACTIVATE':
      // Exactly what the director asked, as the subscription was then.
      return r.payload.action === 'LIFT_SUSPENSION'
        ? t(
            'The suspension is lifted, as with your own Reactivate; a scheduled cancellation stays.',
          )
        : r.payload.action === 'WITHDRAW_CANCELLATION'
          ? t(
              'The scheduled cancellation is withdrawn: the subscription renews at the end of the period.',
            )
          : t(
              'This request does not say whether it is to lift the suspension or to withdraw the cancellation. Decline it; the director can ask again.',
            );
  }
}

/**
 * A plan change: the staff accounts the facility has afterwards, and a warning when more are
 * active than the new plan allows – they all stay active (H74); only new ones wait.
 */
function PlanSeats({
  request,
  detail,
}: {
  request: AdminChangeRequest;
  detail: OrganizationDetail;
}) {
  const limit = request.planSeatLimit;
  const over = limit !== null && detail.seatsUsed > limit;
  return (
    <>
      <p style={{ margin: 0 }}>
        {t('Staff accounts after the change: {limit}', {
          limit: limit === null ? t('No limit') : formatNumber(limit),
        })}
      </p>
      {over && (
        <Alert tone="warning">
          {t(
            '{count} staff accounts are active, more than the new plan allows. They all stay active; new staff accounts can be added again once fewer are active or more seats are agreed.',
            { count: formatNumber(detail.seatsUsed) },
          )}
        </Alert>
      )}
    </>
  );
}

/**
 * Facility page (admin): the facility's change requests – pending ones to approve (the change is
 * applied as requested, with its history and audit) or decline with a reason, then the decided
 * ones and those the system closed, with its note. Fetches its own data and renders nothing when
 * the facility never asked; it sits in the page's stack, under the subscription. Round 3, C1.
 */
export function ChangeRequestsCard({ detail }: { detail: OrganizationDetail }) {
  const query = useChangeRequestQueue({ facilityId: detail.facility.id, status: 'ALL' });
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const ref = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  const items = query.data?.items ?? [];
  // The overview links here (#change-requests): bring the card into view once it is there.
  useEffect(() => {
    if (hash === '#change-requests' && items.length)
      ref.current?.scrollIntoView({ block: 'start' });
  }, [hash, items.length]);
  // A change on this page (by hand, an end, a restart, a payment) writes a history entry and may
  // close a waiting request: look again, so it is not offered for approval any more.
  const latestEvent = detail.events[0]?.id ?? null;
  const seenEvent = useRef(latestEvent);
  const { refetch } = query;
  useEffect(() => {
    if (seenEvent.current === latestEvent) return;
    seenEvent.current = latestEvent;
    void refetch();
  }, [latestEvent, refetch]);
  if (!items.length) return null;
  return (
    <section id="change-requests" ref={ref} aria-label={t('Change requests from directors')}>
      <Card title={t('Change requests from directors')}>
        <Table caption={t('Change requests from directors')}>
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
                      {r.status === 'WITHDRAWN'
                        ? t('Withdrawn by {name} on {date}', {
                            name: r.decidedBy?.fullName ?? '—',
                            date: formatDateTime(r.decidedAt),
                          })
                        : r.status === 'CLOSED'
                          ? t('Closed by the system on {date}', {
                              date: formatDateTime(r.decidedAt),
                            })
                          : t('Decided by {name} on {date}', {
                              name: r.decidedBy?.fullName ?? '—',
                              date: formatDateTime(r.decidedAt),
                            })}
                      {r.decisionNote && <div className="muted">“{decisionNoteText(r)}”</div>}
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {r.status === 'PENDING' && (
                    <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                      <Button
                        size="sm"
                        onClick={() => setDeciding({ request: r, decision: 'approve' })}
                        aria-label={`${t('Approve')} – ${changeKindLabel(r.kind)}`}
                      >
                        {t('Approve')}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setDeciding({ request: r, decision: 'decline' })}
                        aria-label={`${t('Decline')} – ${changeKindLabel(r.kind)}`}
                      >
                        {t('Decline')}
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <Dialog
        open={deciding !== null}
        onClose={() => setDeciding(null)}
        title={
          deciding
            ? deciding.decision === 'approve'
              ? t('Approve the request')
              : t('Decline the request')
            : ''
        }
      >
        {deciding && (
          <DecisionForm {...deciding} detail={detail} onDone={() => setDeciding(null)} />
        )}
      </Dialog>
    </section>
  );
}

function DecisionForm({
  request,
  decision,
  detail,
  onDone,
}: Decision & { detail: OrganizationDetail; onDone: () => void }) {
  const decide = useDecideChange();
  const approving = decision === 'approve';
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { note } = formValues(e.currentTarget);
    decide.mutate({ id: request.id, decision, note: note ?? '' }, { onSuccess: onDone });
  }
  return (
    <form onSubmit={onSubmit} className="stack">
      <p style={{ margin: 0 }}>
        <strong>{changeKindLabel(request.kind)}</strong>
        {describeChange(request) && <> · {describeChange(request)}</>}
      </p>
      {approving ? (
        <>
          <Alert tone="info" title={approvalText(request)}>
            {t(
              'It is applied with the same rules, history and audit as your own changes. The directors are notified.',
            )}
          </Alert>
          {request.kind === 'PLAN' && <PlanSeats request={request} detail={detail} />}
        </>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          {t('Nothing changes. The directors are notified and read your reason.')}
        </p>
      )}
      <TextAreaField
        label={approving ? t('Note') : t('Reason')}
        name="note"
        required={!approving}
        minLength={approving ? undefined : 5}
        maxLength={1000}
        rows={3}
        hint={t('Shown to the facility’s directors.')}
      />
      <ErrorAlert error={decide.error} />
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button type="submit" loading={decide.isPending} variant={approving ? 'primary' : 'danger'}>
          {approving ? t('Approve') : t('Decline')}
        </Button>
      </div>
    </form>
  );
}
