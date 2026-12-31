import type { CustomerSummary } from '@rackplanner/schema';
import { countOf, type MessageKey } from '@rackplanner/text';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type ApiFailure, api, request } from '../api.ts';
import { drawingUrl, navigate } from '../router.ts';
import { useRole, useSession } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Dialog, Field, Link, NoteField, Page, Problem, TextField } from '../ui.tsx';

export function customerProblem(failure: ApiFailure | null): MessageKey | null {
  if (!failure) return null;
  return failure.error === 'other' && failure.reason === 'code_taken' ? 'codeTaken' : 'requestFailed';
}

export function Customers() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { canEdit } = useRole();
  const backupAttention = useSession((s) => s.info?.backupAttention);
  const [customers, setCustomers] = useState<CustomerSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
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
            <>
              <button type="button" onClick={() => setImporting(true)}>
                {t('importCustomer')}
              </button>
              <button type="button" className="primary" onClick={() => setAdding(true)}>
                {t('addCustomer')}
              </button>
            </>
          )}
        </>
      }
    >
      {backupAttention && (
        <p className="issue issue--warning">
          {t('backupAttention')} <Link to="/settings">{t('backupLook')}</Link>
        </p>
      )}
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
              <th scope="col">{t('racksToCheck')}</th>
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
                  <td>
                    {c.racksToCheck > 0 ? (
                      <Link to={`/c/${c.id}`}>{countOf('rack', c.racksToCheck, language)}</Link>
                    ) : (
                      '–'
                    )}
                  </td>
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
      {importing && <ImportCustomer onClose={() => setImporting(false)} />}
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

const IMPORT_PROBLEMS: Record<string, MessageKey> = {
  not_an_archive: 'import_not_an_archive',
  too_new: 'import_too_new',
  archive_invalid: 'import_archive_invalid',
  busy: 'import_busy',
};

function ImportCustomer({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const notify = useStore((s) => s.notify);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setProblem(null);
    // Systems do not agree on what the type of a ZIP file is called.
    const body = file.slice(0, file.size, 'application/zip');
    const result = await request<{ id: string; name: string }>('POST', '/customers/import', body);
    setBusy(false);
    if (result.ok) {
      notify('ok', t('imported', { name: result.data.name }));
      return navigate(`/c/${result.data.id}`);
    }
    const { failure } = result;
    if (failure.error !== 'other') return setProblem('requestFailed');
    setProblem(
      failure.status === 413 ? 'import_too_large' : (IMPORT_PROBLEMS[failure.reason] ?? 'requestFailed'),
    );
  };
  return (
    <Dialog title={t('importCustomer')} onClose={busy ? undefined : onClose}>
      <form className="stack" onSubmit={(e) => void send(e)}>
        <p>{t('importText')}</p>
        <Field label={t('zipFile')}>
          <input
            type="file"
            accept=".zip,application/zip"
            required
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setProblem(null);
            }}
          />
        </Field>
        <Problem>{problem && t(problem)}</Problem>
        <div className="actions">
          <button type="submit" className="primary" disabled={busy || !file}>
            {t(busy ? 'importing' : 'import')}
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
