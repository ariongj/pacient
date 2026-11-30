import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import {
  requestEmergencyAccess,
  takeOverPatient,
  type ClosedFacilityPatient,
} from '../../api/patients';
import { useUser } from '../../auth/AuthContext';
import { Alert, Button, Dialog, ErrorAlert, TextAreaField, TextField } from '../../components/ui';
import { formatDate, fullName } from '../../format';
import { t, tn } from '../../i18n';

/**
 * Taking over a patient whose primary facility has left the Pacient service (H77): nobody there
 * can refer the patient any more, so staff of an active facility take the patient into its care
 * after checking the identity document. The record itself does not change.
 */

type TakenOver = { id: string; firstName: string; lastName: string };

/** Where a clinician opens the chart; reception and directors have no chart. */
function chartBase(role: string) {
  if (role === 'DOCTOR') return '/doctor';
  if (role === 'NURSE') return '/nurse';
  return null;
}

/**
 * The date of birth from the identity document, checked against the record by the server. Used
 * inline (the registration page) and in a dialog (the patient lists).
 */
export function TakeOverForm({
  patient,
  initialDateOfBirth = '',
  showName = true,
  onCancel,
  onDone,
}: {
  patient: { id: string; name: string };
  /** What the registrar already typed from the identity document, if anything. */
  initialDateOfBirth?: string;
  /** False where the text around the form already names the patient. */
  showName?: boolean;
  onCancel?: () => void;
  onDone: (taken: TakenOver) => void;
}) {
  const qc = useQueryClient();
  const [dateOfBirth, setDateOfBirth] = useState(initialDateOfBirth);
  const takeOver = useMutation({
    mutationFn: takeOverPatient,
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['patients'] });
      void qc.invalidateQueries({ queryKey: ['patient', p.id] });
      onDone({ id: p.id, firstName: p.firstName, lastName: p.lastName });
    },
  });
  const attemptsLeft =
    takeOver.error instanceof ApiError && takeOver.error.code === 'DATE_OF_BIRTH_MISMATCH'
      ? (takeOver.error.details as { attemptsLeft?: number } | undefined)?.attemptsLeft
      : undefined;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    takeOver.mutate({ patientId: patient.id, dateOfBirth });
  }

  return (
    <form onSubmit={onSubmit} className="stack">
      {showName && (
        <p>
          <strong>{patient.name}</strong>
        </p>
      )}
      <ul>
        <li>
          {t(
            'The patient becomes a patient of your facility, as if registered here: care team, records and online booking.',
          )}
        </li>
        <li>{t('The record itself does not change.')}</li>
        <li>
          {t(
            'It is recorded in the audit trail and in the patient’s access log, and the patient is told.',
          )}
        </li>
      </ul>
      <TextField
        label={t('Date of birth on the identity document')}
        type="date"
        required
        max={new Date().toISOString().slice(0, 10)}
        value={dateOfBirth}
        onChange={(e) => setDateOfBirth(e.target.value)}
        hint={t(
          'It must match the record exactly. After three wrong dates you wait 24 hours before trying again.',
        )}
      />
      <ErrorAlert error={takeOver.error} />
      {attemptsLeft !== undefined && attemptsLeft > 0 && (
        <p className="muted">{tn(attemptsLeft, '{count} attempt left', '{count} attempts left')}</p>
      )}
      <div className="form-actions">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            {t('Cancel')}
          </Button>
        )}
        <Button type="submit" loading={takeOver.isPending} disabled={!dateOfBirth}>
          {t('Take into our care')}
        </Button>
      </div>
    </form>
  );
}

export function TakeOverDialog({
  patient,
  onClose,
  onDone,
}: {
  patient: { id: string; name: string } | null;
  onClose: () => void;
  onDone: (taken: TakenOver) => void;
}) {
  return (
    <Dialog open={patient !== null} onClose={onClose} title={t('Take into your facility’s care')}>
      {patient && (
        <TakeOverForm
          key={patient.id}
          patient={patient}
          onCancel={onClose}
          onDone={(taken) => {
            onClose();
            onDone(taken);
          }}
        />
      )}
    </Dialog>
  );
}

/** What comes next once the patient is the facility's own. */
export function TakenOverNotice({ patient }: { patient: TakenOver }) {
  const base = chartBase(useUser().role);
  return (
    <Alert
      tone="success"
      title={t('{name} is now a patient of your facility.', { name: fullName(patient) })}
    >
      {base ? (
        <p>
          {t('Join the care team from the chart to open the record.')}{' '}
          <Link to={`${base}/patients/${patient.id}`}>{t('Open chart')}</Link>
        </p>
      ) : (
        <p>{t('The patient is now in your facility’s patient list.')}</p>
      )}
    </Alert>
  );
}

/** Break-glass for a patient of a facility that left the service, opened from the search. */
function EmergencyAccessDialog({
  patient,
  onClose,
}: {
  patient: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const emergency = useMutation({
    mutationFn: requestEmergencyAccess,
    onSuccess: (_d, v) => navigate(`/doctor/patients/${v.patientId}`),
  });
  return (
    <Dialog open={patient !== null} onClose={onClose} title={t('Emergency (break-glass) access')}>
      {patient && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            emergency.mutate({ patientId: patient.id, reason: reason.trim() });
          }}
        >
          <p>
            <strong>{patient.name}</strong>
          </p>
          <Alert tone="danger" title={t('Use only when urgent care requires it')}>
            <ul>
              <li>{t('Access expires automatically after 4 hours.')}</li>
              <li>{t('The reason and every view are recorded in the audit trail.')}</li>
              <li>{t('Your facility director reviews emergency access.')}</li>
              <li>{t('The patient can see that you accessed their record and why.')}</li>
            </ul>
          </Alert>
          <TextAreaField
            label={t('Clinical reason')}
            required
            minLength={10}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            hint={t(
              'At least 10 characters, e.g. “Unconscious patient in ED, treating doctor unavailable”.',
            )}
          />
          <ErrorAlert error={emergency.error} />
          <div className="form-actions">
            <Button variant="secondary" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button
              type="submit"
              variant="danger"
              loading={emergency.isPending}
              disabled={reason.trim().length < 10}
            >
              {t('Open record in emergency mode')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/**
 * The exact national-ID match at a facility that left the service, under a patient search: the
 * take-over (and, for doctors, emergency access) instead of "no patients found".
 */
export function ClosedFacilityResults({ patients }: { patients?: ClosedFacilityPatient[] }) {
  const { role } = useUser();
  const [takingOver, setTakingOver] = useState<{ id: string; name: string } | null>(null);
  const [emergencyFor, setEmergencyFor] = useState<{ id: string; name: string } | null>(null);
  const [taken, setTaken] = useState<TakenOver | null>(null);
  const isDoctor = role === 'DOCTOR';

  return (
    <>
      {taken && <TakenOverNotice patient={taken} />}
      {patients?.map((p) => (
        <Alert
          key={p.id}
          tone="warning"
          title={t('Registered at a facility that has left the service')}
        >
          <p>{t('{name}, born {date}', { name: fullName(p), date: formatDate(p.dateOfBirth) })}</p>
          <p>
            {t(
              'Nobody at that facility can refer the patient any more. After checking the identity document, take the patient into your facility’s care.',
            )}
            {isDoctor && ` ${t('In an emergency, open the record with emergency access.')}`}
          </p>
          <div className="row">
            <Button size="sm" onClick={() => setTakingOver({ id: p.id, name: fullName(p) })}>
              {t('Take into our care')}
            </Button>
            {isDoctor && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => setEmergencyFor({ id: p.id, name: fullName(p) })}
              >
                {t('Emergency access…')}
              </Button>
            )}
          </div>
        </Alert>
      ))}
      <TakeOverDialog patient={takingOver} onClose={() => setTakingOver(null)} onDone={setTaken} />
      {isDoctor && (
        <EmergencyAccessDialog patient={emergencyFor} onClose={() => setEmergencyFor(null)} />
      )}
    </>
  );
}

/**
 * Registering a national ID that belongs to a patient of a facility that left the service: the
 * take-over instead of a dead end, with the date of birth the registrar typed in.
 */
export function ClosedFacilityConflictPanel({
  conflict,
  dateOfBirth,
  onDone,
}: {
  conflict: { patientId: string; firstName: string; lastName: string; dateOfBirth: string };
  dateOfBirth?: string;
  onDone: (taken: TakenOver) => void;
}) {
  const name = fullName(conflict);
  return (
    <Alert tone="warning" title={t('Registered at a facility that has left the service')}>
      <p>
        {t(
          'This national ID belongs to {name}, born {date}, whose facility has left the Pacient service. Do not register the patient again: take the patient into your facility’s care.',
          { name, date: formatDate(conflict.dateOfBirth) },
        )}
      </p>
      <TakeOverForm
        key={conflict.patientId}
        patient={{ id: conflict.patientId, name }}
        initialDateOfBirth={dateOfBirth}
        showName={false}
        onDone={onDone}
      />
    </Alert>
  );
}
