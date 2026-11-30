import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import type { PatientSearchPage } from '../../api/patients';
import type { PatientListItem } from '../../api/types';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorAlert,
  PageHeader,
  Pagination,
  QueryView,
  Tabs,
  TabPanel,
  Table,
  TextField,
} from '../../components/ui';
import { age, formatDate, fullName, humanize } from '../../format';
import { useChartRole } from './chart/shared';
import { ClosedFacilityResults } from '../shared/TakeOver';
import { t, tn } from '../../i18n';

type Scope = 'mine' | 'facility';

export function DoctorPatients() {
  const qc = useQueryClient();
  const { isDoctor, base } = useChartRole();
  const [scope, setScope] = useState<Scope>('mine');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const list = useQuery({
    queryKey: ['patients', scope, search, page],
    queryFn: () =>
      api<PatientSearchPage<PatientListItem>>('/patients', {
        query: { scope, search, page, pageSize: 20 },
      }),
    placeholderData: keepPreviousData,
  });

  const join = useMutation({
    mutationFn: (id: string) => api(`/patients/${id}/care-team`, { method: 'POST', body: {} }),
    onSuccess: (_d, id) => {
      void qc.invalidateQueries({ queryKey: ['patients'] });
      void qc.invalidateQueries({ queryKey: ['patient', id] });
    },
  });

  function onSearch(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setSearch(draft.trim());
  }

  return (
    <>
      <PageHeader
        title={t('Patients')}
        actions={
          isDoctor ? (
            <Link to="/doctor/patients/new" className="btn btn-primary btn-md">
              {t('Register patient')}
            </Link>
          ) : undefined
        }
      />
      <Card>
        <Tabs<Scope>
          label={t('Patient list scope')}
          active={scope}
          onChange={(s) => {
            setScope(s);
            setPage(1);
          }}
          tabs={[
            { id: 'mine', label: t('In my care') },
            { id: 'facility', label: t('Registered at my facility') },
          ]}
        />
        <TabPanel id={scope}>
          <form className="search-bar" onSubmit={onSearch} role="search">
            <TextField
              label={t('Search by name or national ID')}
              type="search"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={100}
            />
            <Button type="submit">{t('Search')}</Button>
            {search && (
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft('');
                  setSearch('');
                  setPage(1);
                }}
              >
                {t('Clear')}
              </Button>
            )}
          </form>
          {scope === 'facility' && (
            <p className="muted">
              {t(
                'Joining a patient’s care team gives you access to their record. It is recorded in the audit trail and shown to the patient in their access log.',
              )}
            </p>
          )}
          <ErrorAlert error={join.error} />
          <QueryView query={list}>
            {(data) => (
              <>
                {/* A patient of a facility that left the service, by exact national ID. */}
                <ClosedFacilityResults key={search} patients={data.closedFacilityPatients} />
                {data.items.length === 0 ? (
                  !data.closedFacilityPatients?.length && (
                    <EmptyState title={t('No patients found')}>
                      {search
                        ? t('Try a different name or national ID.')
                        : t('No patients in this list yet.')}
                    </EmptyState>
                  )
                ) : (
                  <>
                    <Table caption={t('Patients')}>
                      <thead>
                        <tr>
                          <th>{t('Name')}</th>
                          <th>{t('National ID')}</th>
                          <th>{t('Date of birth')}</th>
                          <th>{t('Sex')}</th>
                          <th>{t('Portal')}</th>
                          <th>{t('Care')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.items.map((p) => (
                          <tr key={p.id}>
                            <td>
                              <Link to={`${base}/patients/${p.id}`}>
                                {p.temporaryIdentity === 'UNIDENTIFIED'
                                  ? fullName(p)
                                  : `${p.lastName}, ${p.firstName}`}
                              </Link>
                            </td>
                            <td>
                              <code>{p.nationalId}</code>
                            </td>
                            <td>
                              {formatDate(p.dateOfBirth)} (
                              {t('{age} y', { age: age(p.dateOfBirth) })})
                            </td>
                            <td>{humanize(p.sex)}</td>
                            <td>
                              {p.hasPortalAccount ? (
                                <Badge tone="success">{t('Active')}</Badge>
                              ) : (
                                <Badge>{t('None')}</Badge>
                              )}
                            </td>
                            <td>
                              {p.inMyCare ? (
                                <Badge tone="info">{t('In my care')}</Badge>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  loading={join.isPending && join.variables === p.id}
                                  onClick={() => join.mutate(p.id)}
                                  aria-label={t('Join care team of {name}', { name: fullName(p) })}
                                >
                                  {t('Join care team')}
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                    <p className="muted">{tn(data.total, '{count} patient', '{count} patients')}</p>
                    <Pagination page={data.page} totalPages={data.totalPages} onChange={setPage} />
                  </>
                )}
              </>
            )}
          </QueryView>
        </TabPanel>
      </Card>
    </>
  );
}
