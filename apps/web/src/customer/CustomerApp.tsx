import type { ViewSummary } from '@rackplanner/core';
import { type ReactNode, useEffect, useState } from 'react';
import { request } from '../api.ts';
import { Account } from '../pages/Account.tsx';
import { RackLink } from '../pages/RackLink.tsx';
import { SetUp, SignIn } from '../pages/SignIn.tsx';
import { matchPath, navigate, usePath } from '../router.ts';
import { useSession } from '../session.ts';
import { AccountMenu, Failed, Notice, useSessionStart } from '../shell.tsx';
import { useTranslate } from '../store.ts';
import { Link, Page } from '../ui.tsx';
import { ViewPage } from './ViewPage.tsx';

const viewOf = (customerId: string) => `/c/${encodeURIComponent(customerId)}`;

/** The application for customers: signing in, choosing a dossier when there are several, and looking. */
export function CustomerApp() {
  const t = useTranslate();
  const path = usePath();
  const { info, status, refresh } = useSessionStart();
  if (status === 'failed') return <Failed retry={() => void refresh()} />;
  if (!info) return <p className="empty-state">{t('loading')}</p>;
  if (info.authMode === 'local' && path === '/setup') return <SetUp />;
  if (!info.user) return <SignIn />;

  const view = matchPath<'id'>('/c/:id', path) ?? matchPath<'id' | 'designId'>('/c/:id/d/:designId', path);
  if (view) {
    const designId = 'designId' in view ? String(view.designId) : null;
    return (
      <ViewPage customerId={view.id} designId={designId} base={viewOf(view.id)} menu={<AccountMenu />} />
    );
  }
  const rack = matchPath<'id'>('/r/:id', path);
  if (rack) {
    return (
      <Shell>
        <RackLink rackId={rack.id} />
      </Shell>
    );
  }
  if (path === '/') {
    return (
      <Shell>
        <Dossiers />
      </Shell>
    );
  }
  if (info.authMode === 'local' && path === '/account') {
    return (
      <Shell>
        <Account />
      </Shell>
    );
  }
  return (
    <Shell>
      <p className="empty-state">{t('pageNotFound')}</p>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const appName = useSession((s) => s.info?.appName);
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">
          {appName}
        </Link>
        <div className="topbar-end">
          <AccountMenu />
        </div>
      </header>
      {children}
      <Notice />
    </div>
  );
}

function Dossiers() {
  const t = useTranslate();
  const [list, setList] = useState<ViewSummary[] | 'failed' | null>(null);
  const load = async () => {
    const result = await request<ViewSummary[]>('GET', '/view');
    if (!result.ok) return setList('failed');
    const [only] = result.data;
    if (only && result.data.length === 1) navigate(viewOf(only.id), { replace: true });
    else setList(result.data);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page opens
  useEffect(() => {
    void load();
  }, []);
  if (list === 'failed') return <Failed retry={() => void load()} />;
  if (!list) return <p className="empty-state">{t('loading')}</p>;
  return (
    <Page title={t('yourNetworks')}>
      {list.length === 0 && <p>{t('noDossiers')}</p>}
      <ul className="rows">
        {list.map(({ id, name }) => (
          <li key={id}>
            <Link to={viewOf(id)} className="list-link">
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
