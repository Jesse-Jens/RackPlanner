import type { OwnAccount } from '@rackplanner/schema';
import { startRegistration } from '@simplewebauthn/browser';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { request } from '../api.ts';
import { useSession } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Field, Page, Problem } from '../ui.tsx';

/** Ways to sign in to the own account. Only for local accounts. */
export function Account() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const user = useSession((s) => s.info?.user);
  const [account, setAccount] = useState<OwnAccount | null>(null);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState(false);

  const load = useCallback(async () => {
    const result = await request<OwnAccount>('GET', '/auth/account');
    if (result.ok) setAccount(result.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(false);
    try {
      type Json = Parameters<typeof startRegistration>[0]['optionsJSON'];
      const start = await request<{ challengeId: string; options: Json }>(
        'POST',
        '/auth/passkeys/options',
        {},
      );
      if (!start.ok) return setProblem(true);
      const credential = await startRegistration({ optionsJSON: start.data.options });
      const body = { challengeId: start.data.challengeId, name, credential };
      const result = await request('POST', '/auth/passkeys', body);
      if (!result.ok) return setProblem(true);
      setName('');
      await load();
    } catch {
      setProblem(true);
    }
  };
  const remove = async (id: string) => {
    const result = await request('DELETE', `/auth/passkeys/${encodeURIComponent(id)}`);
    setProblem(!result.ok);
    await load();
  };

  if (!account) return null;
  const only = account.passkeys.length === 1 && !account.hasPassword;
  return (
    <Page title={t('account')} intro={`${user?.name}, ${account.email}`}>
      <section className="stack">
        <h3>{t('passkeys')}</h3>
        <ul className="rows">
          {account.passkeys.map((p) => (
            <li key={p.id}>
              <span>
                <strong>{p.name}</strong>
                <small>
                  {t('lastUsed')}:{' '}
                  {p.lastUsedAt ? new Date(p.lastUsedAt).toLocaleString(language) : t('never')}
                </small>
              </span>
              <button type="button" className="danger" disabled={only} onClick={() => void remove(p.id)}>
                {t('remove')}
              </button>
            </li>
          ))}
        </ul>
        {only && <p>{t('lastPasskey')}</p>}
        <form className="inline-form" onSubmit={(e) => void add(e)}>
          <Field label={t('passkeyName')}>
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          </Field>
          <button type="submit" className="primary">
            {t('addPasskey')}
          </button>
        </form>
        <Problem>{problem && t('passkeyFailed')}</Problem>
        <p>{t(account.hasPassword ? 'passwordActive' : 'passwordNone')}</p>
      </section>
    </Page>
  );
}
