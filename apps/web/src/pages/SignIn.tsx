import type { InviteInfo } from '@rackplanner/schema';
import type { MessageKey } from '@rackplanner/text';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import { type ApiFailure, request } from '../api.ts';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';
import { BrandName } from '../shell.tsx';
import { useTranslate } from '../store.ts';
import { Field, Problem } from '../ui.tsx';

const REASONS: Record<string, MessageKey> = {
  sign_in_failed: 'signInFailed',
  too_many_attempts: 'tooManyAttempts',
  too_many_requests: 'tooManyAttempts',
  invite_invalid: 'inviteInvalid',
  wrong_code: 'wrongCode',
  passkey_refused: 'passkeyFailed',
  offline: 'noConnection',
};

function reasonKey(failure: ApiFailure): MessageKey {
  return (failure.error === 'other' && REASONS[failure.reason]) || 'requestFailed';
}

type Options<T> = { challengeId: string; options: T };

export function Gate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="gate">
      <p className="gate-brand">
        <BrandName />
      </p>
      <div className="gate-panel">
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** Runs one attempt at a time and turns the outcome into a message. */
function useAttempt() {
  const t = useTranslate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = async (run: () => Promise<ApiFailure | null>) => {
    setBusy(true);
    setProblem(null);
    try {
      const failure = await run();
      if (failure) setProblem(t(reasonKey(failure)));
      else await useSession.getState().refresh();
    } catch {
      // The person closed the browser's passkey window, or the device refused.
      setProblem(t('passkeyFailed'));
    }
    setBusy(false);
  };
  return { busy, problem, attempt };
}

const text = (data: FormData, name: string) => String(data.get(name) ?? '');

export function SignIn() {
  const t = useTranslate();
  const { info } = useSession();
  const { busy, problem, attempt } = useAttempt();

  if (info?.authMode === 'cloudflare-access') {
    return (
      <Gate title={t('noAccess')}>
        <p>{t('noAccessText')}</p>
        <a className="button" href="/cdn-cgi/access/logout">
          {t('otherAccount')}
        </a>
      </Gate>
    );
  }
  if (info?.authMode === 'development') return <DemoSignIn />;

  const withPasskey = () =>
    attempt(async () => {
      type Json = Parameters<typeof startAuthentication>[0]['optionsJSON'];
      const start = await request<Options<Json>>('POST', '/auth/passkey/options', {});
      if (!start.ok) return start.failure;
      const credential = await startAuthentication({ optionsJSON: start.data.options });
      const { challengeId } = start.data;
      const result = await request('POST', '/auth/passkey', { challengeId, credential });
      return result.ok ? null : result.failure;
    });
  const withPassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void attempt(async () => {
      const body = { email: text(data, 'email'), password: text(data, 'password'), code: text(data, 'code') };
      const result = await request('POST', '/auth/password', body);
      return result.ok ? null : result.failure;
    });
  };

  return (
    <Gate title={t('signIn')}>
      {info?.needsSetup && <p className="issue issue--unverifiable">{t('needsSetup')}</p>}
      <button type="button" className="primary" disabled={busy} onClick={() => void withPasskey()}>
        {t('signInPasskey')}
      </button>
      <p className="gate-or">{t('orWithPassword')}</p>
      <form className="stack" onSubmit={withPassword}>
        <Field label={t('email')}>
          <input name="email" type="email" autoComplete="username" required />
        </Field>
        <Field label={t('password')}>
          <input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <CodeField />
        <Problem>{problem}</Problem>
        <button type="submit" disabled={busy}>
          {t('signIn')}
        </button>
      </form>
    </Gate>
  );
}

function CodeField() {
  const t = useTranslate();
  return (
    <Field label={t('totpCode')}>
      <input
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        className="mono"
      />
    </Field>
  );
}

/** Development mode, customer side: choose one of the made-up accounts. */
function DemoSignIn() {
  const t = useTranslate();
  const { attempt } = useAttempt();
  const [accounts, setAccounts] = useState<{ name: string; email: string }[]>([]);
  useEffect(() => {
    void request<typeof accounts>('GET', '/dev/accounts').then((r) => r.ok && setAccounts(r.data));
  }, []);
  return (
    <Gate title={t('demoAccounts')}>
      <p>{t('demoAccountsText')}</p>
      <div className="stack">
        {accounts.map(({ name, email }) => (
          <button
            key={email}
            type="button"
            onClick={() =>
              void attempt(async () => {
                const result = await request('POST', '/dev/sign-in', { email });
                return result.ok ? null : result.failure;
              })
            }
          >
            {name}
          </button>
        ))}
      </div>
    </Gate>
  );
}

/** Opened with a one-time link: choose a passkey, or a password with a code from an app. */
export function SetUp() {
  const t = useTranslate();
  const [token] = useState(() => window.location.hash.slice(1));
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [profile, setProfile] = useState({ name: '', email: '' });
  const { busy, problem, attempt } = useAttempt();

  useEffect(() => {
    void request<InviteInfo>('POST', '/auth/invite', { token }).then((result) => {
      if (result.ok) setInvite(result.data);
      else setInvalid(true);
    });
  }, [token]);

  if (invalid) {
    return (
      <Gate title={t('setUpAccount')}>
        <Problem>{t('inviteInvalid')}</Problem>
        <a className="button" href="/">
          {t('signIn')}
        </a>
      </Gate>
    );
  }
  if (!invite) return null;
  const first = invite.profile === null;
  const about = first ? { profile } : {};
  const done = <T,>(result: { ok: true; data: T } | { ok: false; failure: ApiFailure }) => {
    if (!result.ok) return result.failure;
    navigate('/', { replace: true });
    return null;
  };
  const withPasskey = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      type Json = Parameters<typeof startRegistration>[0]['optionsJSON'];
      const start = await request<Options<Json>>('POST', '/auth/setup/passkey/options', { token, ...about });
      if (!start.ok) return start.failure;
      const credential = await startRegistration({ optionsJSON: start.data.options });
      const body = { token, ...about, challengeId: start.data.challengeId, credential };
      return done(await request('POST', '/auth/setup/passkey', body));
    });
  };
  const withPassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { token, ...about, password: text(data, 'password'), code: text(data, 'code') };
    void attempt(async () => done(await request('POST', '/auth/setup/password', body)));
  };
  const qr = `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(invite.totpUri))}`;

  return (
    <Gate title={t('setUpAccount')}>
      <form id="passkey" className="stack" onSubmit={withPasskey}>
        {first ? (
          <>
            <p>{t('firstAdmin')}</p>
            <Field label={t('name')}>
              <input
                value={profile.name}
                onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                autoComplete="name"
                required
              />
            </Field>
            <Field label={t('email')}>
              <input
                type="email"
                value={profile.email}
                onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                autoComplete="email"
                required
              />
            </Field>
          </>
        ) : (
          <p>
            <strong>{invite.profile?.name}</strong>, {invite.profile?.email}
          </p>
        )}
        <Problem>{problem}</Problem>
        <button type="submit" className="primary" disabled={busy}>
          {t('createPasskey')}
        </button>
      </form>
      <details>
        <summary>{t('usePasswordInstead')}</summary>
        <form className="stack" onSubmit={withPassword}>
          <Field label={t('newPassword')} hint={t('passwordHint')}>
            <input name="password" type="password" minLength={12} autoComplete="new-password" required />
          </Field>
          <p>{t('scanTotp')}</p>
          <img src={qr} alt={t('totpQr')} width={180} height={180} />
          <p>
            {t('orTypeSecret')} <span className="mono">{invite.totpSecret}</span>
          </p>
          <CodeField />
          <button type="submit" disabled={busy}>
            {t('saveAccount')}
          </button>
        </form>
      </details>
    </Gate>
  );
}
