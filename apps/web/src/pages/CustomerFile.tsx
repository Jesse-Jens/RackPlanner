import type { CustomerDetails, CustomerSummary } from '@rackplanner/schema';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type ApiFailure, api, request } from '../api.ts';
import { navigate } from '../router.ts';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, Link, NoteField, Page, Problem, TextField } from '../ui.tsx';
import { customerProblem, drawingUrl } from './Customers.tsx';

/** Name, notes and drawings of one customer. */
export function CustomerFile({ id }: { id: string }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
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
        <ul className="rows">
          {summary?.drawings.map((drawing) => (
            <li key={drawing.id}>
              <span>
                <Link to={drawingUrl(id, drawing.id)} className="list-link">
                  {drawing.name}
                </Link>
                <small>
                  {t(`drawing_${drawing.kind}`)}, {t('lastChanged').toLowerCase()}{' '}
                  {new Date(drawing.changedAt).toLocaleString(language)}
                </small>
              </span>
            </li>
          ))}
        </ul>
      </section>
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
      {isAdmin && (
        <section className="stack">
          <h3>{t('deleteCustomer')}</h3>
          <p>{t('deleteCustomerText')}</p>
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
        <p>{t('deleteCustomerText')}</p>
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
