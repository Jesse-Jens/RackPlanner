import { type Customer, ROLES, type Role, type UserAccount } from '@rackplanner/schema';
import { type MessageKey, NAMES, nameOf } from '@rackplanner/text';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type ApiFailure, api, request } from '../api.ts';
import { useSession } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, Dialog, Field, Page, Problem } from '../ui.tsx';

const REASONS: Record<string, MessageKey> = { email_taken: 'emailTaken', last_admin: 'lastAdmin' };

type Draft = Pick<UserAccount, 'name' | 'email' | 'role' | 'customerIds' | 'disabled'> & {
  id: string | null;
};
const EMPTY: Draft = {
  id: null,
  name: '',
  email: '',
  role: 'technician',
  customerIds: [],
  disabled: false,
};

export function Users() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const local = useSession((s) => s.info?.authMode === 'local');
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);

  const load = useCallback(async () => {
    const [people, dossiers] = await Promise.all([request<UserAccount[]>('GET', '/users'), api.customers()]);
    if (people.ok) setUsers(people.data);
    if (dossiers.ok) setCustomers(dossiers.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const invite = async (user: UserAccount) => {
    const result = await request<{ url: string }>('POST', `/users/${user.id}/invite`, {});
    if (result.ok) setLink({ name: user.name, url: result.data.url });
  };
  const customerNames = (ids: readonly string[]) =>
    ids.flatMap((id) => customers.find((c) => c.id === id)?.name ?? []).join(', ');

  return (
    <Page
      title={t('users')}
      actions={
        <button type="button" className="primary" onClick={() => setDraft(EMPTY)}>
          {t('addUser')}
        </button>
      }
    >
      <table className="list">
        <thead>
          <tr>
            <th scope="col">{t('name')}</th>
            <th scope="col">{t('role')}</th>
            <th scope="col">{t('dossiers')}</th>
            <th scope="col">{t('lastSignIn')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr key={user.id}>
              <td>
                <strong>{user.name}</strong>
                <small>{user.email}</small>
              </td>
              <td>
                {nameOf(NAMES.role, user.role, language)}
                {user.disabled && <span className="tag">{t('disabled')}</span>}
              </td>
              <td>{user.role === 'customer' ? customerNames(user.customerIds) || t('none') : t('all')}</td>
              <td>
                {user.lastSignInAt
                  ? new Date(user.lastSignInAt).toLocaleString(language)
                  : local && !user.ready
                    ? t('notSetUp')
                    : t('never')}
              </td>
              <td className="row-actions">
                {local && !user.disabled && (
                  <button type="button" onClick={() => void invite(user)}>
                    {t(user.ready ? 'resetAccess' : 'makeInvite')}
                  </button>
                )}
                <button type="button" onClick={() => setDraft(user)}>
                  {t('edit')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {draft && (
        <UserDialog
          draft={draft}
          customers={customers}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            void load();
          }}
        />
      )}
      {link && (
        <Dialog title={t('inviteFor', { name: link.name })} onClose={() => setLink(null)}>
          <p>{t('inviteText')}</p>
          <input readOnly value={link.url} className="mono" onFocus={(e) => e.target.select()} />
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() => void navigator.clipboard?.writeText(link.url)}
            >
              {t('copy')}
            </button>
          </div>
        </Dialog>
      )}
    </Page>
  );
}

function UserDialog(props: {
  draft: Draft;
  customers: Customer[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { customers, onClose, onSaved } = props;
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const [draft, setDraft] = useState(props.draft);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const { id, name, email, role, customerIds, disabled } = draft;
    const result = id
      ? await request('PATCH', `/users/${id}`, { name, role, disabled, customerIds })
      : await request('POST', '/users', { name, email, role, customerIds });
    if (result.ok) onSaved();
    else setFailure(result.failure);
  };
  const reason = failure?.error === 'other' ? REASONS[failure.reason] : undefined;

  return (
    <Dialog title={t(draft.id ? 'editUser' : 'addUser')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => void save(e)}>
        <Field label={t('name')}>
          <input
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            required
            maxLength={120}
          />
        </Field>
        <Field label={t('email')} hint={draft.id ? t('emailFixed') : undefined}>
          <input
            type="email"
            value={draft.email}
            disabled={draft.id !== null}
            onChange={(e) => set({ email: e.target.value })}
            required
          />
        </Field>
        <Field label={t('role')} hint={t(`roleHint_${draft.role}`)}>
          <select value={draft.role} onChange={(e) => set({ role: e.target.value as Role })}>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {nameOf(NAMES.role, role, language)}
              </option>
            ))}
          </select>
        </Field>
        {draft.role === 'customer' && (
          <fieldset>
            <legend>{t('mayOpen')}</legend>
            {customers.map((c) => (
              <Check
                key={c.id}
                label={c.name}
                checked={draft.customerIds.includes(c.id)}
                onChange={(on) =>
                  set({
                    customerIds: on
                      ? [...draft.customerIds, c.id]
                      : draft.customerIds.filter((id) => id !== c.id),
                  })
                }
              />
            ))}
          </fieldset>
        )}
        {draft.id && (
          <Check
            label={t('blockAccess')}
            checked={draft.disabled}
            onChange={(disabled) => set({ disabled })}
          />
        )}
        <Problem>{failure && t(reason ?? 'requestFailed')}</Problem>
        <div className="actions">
          <button type="submit" className="primary">
            {t('save')}
          </button>
          <button type="button" onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
