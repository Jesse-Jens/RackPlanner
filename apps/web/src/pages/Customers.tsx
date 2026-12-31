import type { CustomerSummary } from '@rackplanner/schema';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type ApiFailure, api, request } from '../api.ts';
import type { MessageKey } from '../i18n.ts';
import { navigate } from '../router.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, Link, NoteField, Page, Problem, TextField } from '../ui.tsx';

export const drawingUrl = (customerId: string, drawingId: string) => `/c/${customerId}/d/${drawingId}`;

export function customerProblem(failure: ApiFailure | null): MessageKey | null {
  if (!failure) return null;
  return failure.error === 'other' && failure.reason === 'code_taken' ? 'codeTaken' : 'requestFailed';
}

export function Customers() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { canEdit } = useRole();
  const [customers, setCustomers] = useState<CustomerSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    const result = await api.customers();
    setFailed(!result.ok);
    if (result.ok) setCustomers(result.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const wanted = query.trim().toLowerCase();
  const shown = (customers ?? []).filter((c) => `${c.name} ${c.shortCode}`.toLowerCase().includes(wanted));
  return (
    <Page
      title={t('customers')}
      actions={
        <>
          <input
            type="search"
            className="filter"
            value={query}
            placeholder={t('searchCustomers')}
            aria-label={t('searchCustomers')}
            onChange={(e) => setQuery(e.target.value)}
          />
          {canEdit && (
            <button type="button" className="primary" onClick={() => setAdding(true)}>
              {t('addCustomer')}
            </button>
          )}
        </>
      }
    >
      {failed && (
        <div>
          <p>{t('loadFailed')}</p>
          <button type="button" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      )}
      {customers && (
        <table className="list">
          <thead>
            <tr>
              <th scope="col">{t('customer')}</th>
              <th scope="col">{t('racks')}</th>
              <th scope="col">{t('devices')}</th>
              <th scope="col" className="wide-only">
                {t('lastChanged')}
              </th>
              <th scope="col">
                <span className="visually-hidden">{t('actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const main = c.drawings.find((d) => d.kind === 'existing') ?? c.drawings[0];
              return (
                <tr key={c.id}>
                  <td>
                    <Link to={main ? drawingUrl(c.id, main.id) : `/c/${c.id}`} className="list-link">
                      {c.name}
                    </Link>
                    <span className="tag">{c.shortCode}</span>
                  </td>
                  <td>{c.racks}</td>
                  <td>{c.devices}</td>
                  <td className="wide-only">
                    {c.lastChangedAt ? new Date(c.lastChangedAt).toLocaleString(language) : '–'}
                  </td>
                  <td className="row-actions">
                    <Link to={`/c/${c.id}`}>{t('customerFile')}</Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {customers && shown.length === 0 && (
        <p className="empty-state">{t(customers.length === 0 ? 'noCustomersYet' : 'nothingFound')}</p>
      )}
      {adding && <AddCustomer onClose={() => setAdding(false)} />}
    </Page>
  );
}

function AddCustomer({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const [name, setName] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [internalNotes, setNotes] = useState('');
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const problem = customerProblem(failure);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const result = await request<{ id: string; drawingId: string }>('POST', '/customers', {
      name,
      shortCode,
      internalNotes,
      drawingName: t('existingNetwork'),
    });
    if (result.ok) navigate(`${drawingUrl(result.data.id, result.data.drawingId)}?view=map`);
    else setFailure(result.failure);
  };
  return (
    <Dialog title={t('addCustomer')} onClose={onClose}>
      <form className="form" onSubmit={(e) => void save(e)}>
        <TextField label={t('name')} value={name} required onChange={setName} wide />
        <TextField
          label={t('shortCode')}
          hint={t('shortCodeHint')}
          value={shortCode}
          maxLength={12}
          required
          onChange={setShortCode}
          wide
        />
        <NoteField
          label={t('internalNotes')}
          hint={t('internalNotesHint')}
          value={internalNotes}
          maxLength={8000}
          onChange={setNotes}
        />
        <Problem>{problem && t(problem)}</Problem>
        <div className="actions field--wide">
          <button type="submit" className="primary">
            {t('addCustomer')}
          </button>
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
