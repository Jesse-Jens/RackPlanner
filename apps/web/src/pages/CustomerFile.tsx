import { checkIsDue } from '@rackplanner/core';
import type { CustomerDetails, CustomerSummary } from '@rackplanner/schema';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type ApiFailure, api, request } from '../api.ts';
import { CheckMark, dayText } from '../panels/RackCheck.tsx';
import { drawingUrl, navigate } from '../router.ts';
import { useRole, useSettings } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, Link, NoteField, Page, Problem, TextField } from '../ui.tsx';
import { Drawings } from '../views/Drawings.tsx';
import { useDownload } from '../views/FilesTab.tsx';
import { customerProblem } from './Customers.tsx';
import { ViewSection } from './ViewSection.tsx';

/** Name, notes and drawings of one customer. */
export function CustomerFile({ id }: { id: string }) {
  const t = useTranslate();
  const { isAdmin, canEdit } = useRole();
  const [customer, setCustomer] = useState<CustomerDetails | null>(null);
  const [summary, setSummary] = useState<CustomerSummary | null>(null);
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    const [details, all] = await Promise.all([api.customer(id), api.customers()]);
    if (details.ok) setCustomer(details.data);
    else setMissing(true);
    if (all.ok) setSummary(all.data.find((c) => c.id === id) ?? null);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (missing) return <p className="empty-state">{t('pageNotFound')}</p>;
  if (!customer) return <p className="empty-state">{t('loading')}</p>;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const { name, shortCode, internalNotes } = customer;
    const result = await request('PATCH', `/customers/${id}`, { name, shortCode, internalNotes });
    setFailure(result.ok ? null : result.failure);
    if (!result.ok) return;
    useStore.getState().notify('ok', t('saved'));
    // An open drawing still shows the old name.
    useStore.getState().close();
    void load();
  };
  const problem = customerProblem(failure);
  return (
    <Page title={summary?.name ?? customer.name}>
      <section className="stack">
        <h3>{t('drawings')}</h3>
        <Drawings customerId={id} drawings={customer.drawings} changed={() => void load()} />
      </section>
      <RackChecks customer={customer} />
      <ViewSection customer={customer} changed={() => void load()} />
      <form className="form form--page" onSubmit={(e) => void save(e)}>
        <h3 className="field--wide">{t('details')}</h3>
        <TextField
          label={t('name')}
          value={customer.name}
          required
          onChange={(name) => setCustomer({ ...customer, name })}
        />
        <TextField
          label={t('shortCode')}
          hint={t('shortCodeHint')}
          value={customer.shortCode}
          maxLength={12}
          required
          onChange={(shortCode) => setCustomer({ ...customer, shortCode })}
        />
        <NoteField
          label={t('internalNotes')}
          hint={t('internalNotesHint')}
          value={customer.internalNotes}
          maxLength={8000}
          onChange={(internalNotes) => setCustomer({ ...customer, internalNotes })}
        />
        <Problem>{problem && t(problem)}</Problem>
        {canEdit && (
          <div className="actions field--wide">
            <button type="submit" className="primary">
              {t('save')}
            </button>
          </div>
        )}
      </form>
      <ArchiveSection id={id} />
      {isAdmin && (
        <section className="stack">
          <h3>{t('deleteCustomer')}</h3>
          <DeleteText />
          <div className="actions">
            <button type="button" className="danger" onClick={() => setDeleting(true)}>
              {t('deleteCustomer')}
            </button>
          </div>
        </section>
      )}
      {deleting && summary && (
        <DeleteCustomer id={id} name={summary.name} onClose={() => setDeleting(false)} />
      )}
    </Page>
  );
}

/** Which racks somebody has to look at again, the ones that are due first. */
function RackChecks({ customer }: { customer: CustomerDetails }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { checkIntervalMonths } = useSettings();
  const drawing = customer.drawings.find((d) => d.kind === 'existing' && !d.archivedAt);
  if (customer.racks.length === 0 || !drawing) return null;
  const now = new Date();
  const racks = customer.racks
    .map((rack) => ({ ...rack, due: checkIsDue(rack.lastCheckedAt, checkIntervalMonths, now) }))
    .toSorted((a, b) => Number(b.due) - Number(a.due));
  return (
    <section className="stack" aria-labelledby="rack-checks">
      <h3 id="rack-checks">{t('rackChecks')}</h3>
      <p className="hint">{t('rackChecksText', { n: checkIntervalMonths })}</p>
      <div className="table-box">
        <table className="list">
          <thead>
            <tr>
              <th scope="col">{t('rack')}</th>
              <th scope="col">{t('room')}</th>
              <th scope="col">{t('lastChecked')}</th>
              <th scope="col">{t('status')}</th>
            </tr>
          </thead>
          <tbody>
            {racks.map(({ id, name, room, lastCheckedAt, lastCheckedBy, due }) => (
              <tr key={id}>
                <td>
                  <Link
                    to={`${drawingUrl(customer.id, drawing.id)}?${new URLSearchParams({ view: 'rack', rack: id })}`}
                    className="list-link"
                  >
                    {name}
                  </Link>
                </td>
                <td>{room}</td>
                <td>
                  {lastCheckedAt
                    ? t('checkedBy', { date: dayText(lastCheckedAt, language), name: lastCheckedBy ?? '?' })
                    : t('neverChecked')}
                </td>
                <td>
                  <CheckMark due={due} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ArchiveSection({ id }: { id: string }) {
  const t = useTranslate();
  const { busy, problem, start } = useDownload();
  return (
    <section className="stack" aria-labelledby="archive">
      <h3 id="archive">{t('archiveTitle')}</h3>
      <p>{t('archiveText')}</p>
      <div className="actions">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void start(`/customers/${encodeURIComponent(id)}/archive`)}
        >
          {t(busy ? 'making' : 'archiveDownload')}
        </button>
      </div>
      <Problem>{problem && t(problem)}</Problem>
    </section>
  );
}

/** What goes, and when it is gone from the backups too. */
function DeleteText() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { backupKeepDays } = useSettings();
  const last = new Date();
  last.setDate(last.getDate() + backupKeepDays);
  return <p>{t('deleteCustomerText', { date: last.toLocaleDateString(language, { dateStyle: 'long' }) })}</p>;
}

function DeleteCustomer({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const t = useTranslate();
  const [typed, setTyped] = useState('');
  const [failed, setFailed] = useState(false);
  const remove = async (event: FormEvent) => {
    event.preventDefault();
    const result = await request('DELETE', `/customers/${id}`, { name: typed });
    if (!result.ok) return setFailed(true);
    useStore.getState().close();
    useStore.getState().notify('ok', t('removed', { name }));
    navigate('/', { replace: true });
  };
  return (
    <Dialog title={t('deleteCustomer')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => void remove(e)}>
        <DeleteText />
        <TextField label={t('typeName', { name })} value={typed} onChange={setTyped} />
        <Problem>{failed && t('requestFailed')}</Problem>
        <div className="actions">
          <button type="submit" className="danger" disabled={typed !== name}>
            {t('deleteCustomer')}
          </button>
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
