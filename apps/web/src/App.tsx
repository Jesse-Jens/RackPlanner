import { useCallback, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Account } from './pages/Account.tsx';
import { Audit } from './pages/Audit.tsx';
import { CustomerFile } from './pages/CustomerFile.tsx';
import { Customers } from './pages/Customers.tsx';
import { Library } from './pages/Library.tsx';
import { ModelPage } from './pages/ModelBuilder.tsx';
import { Preview, PreviewLink } from './pages/Preview.tsx';
import { RackLink } from './pages/RackLink.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SetUp, SignIn } from './pages/SignIn.tsx';
import { Users } from './pages/Users.tsx';
import { allQueues } from './queue-db.ts';
import { matchPath, usePath } from './router.ts';
import { useRole, useSession } from './session.ts';
import { AccountMenu, BrandName, Failed, Notice, useSessionStart } from './shell.tsx';
import { useStore, useTranslate } from './store.ts';
import { Link } from './ui.tsx';
import { DrawingTag } from './views/Drawings.tsx';
import { Workspace } from './workspace/Workspace.tsx';

function Header() {
  const t = useTranslate();
  const path = usePath();
  const { signOut } = useSession();
  const { isAdmin } = useRole();
  const dossier = useStore((s) => s.dossier);
  const leave = async () => {
    const stored = (await allQueues().catch(() => [])).reduce((sum, q) => sum + q.commands.length, 0);
    const { kept, pending } = useStore.getState();
    const waiting = stored + (kept === 'no' ? pending.length : 0);
    if (waiting === 0 || window.confirm(t('signOutUnsent', { n: waiting }))) await signOut();
  };
  const here = path.startsWith('/c/');
  const inDrawing = matchPath('/c/:customerId/d/:drawingId', path) !== null;
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        <BrandName />
      </Link>
      {dossier && inDrawing && (
        <h1>
          <Link to={`/c/${dossier.customer.id}`}>{dossier.customer.name}</Link>
          <span>{dossier.drawing.name}</span>
          <DrawingTag drawing={dossier.drawing} />
        </h1>
      )}
      {dossier && inDrawing && <PreviewLink dossier={dossier} />}
      <nav aria-label={t('mainMenu')}>
        <Link to="/" current={here || path === '/'}>
          {t('customers')}
        </Link>
        <Link to="/library" current={path.startsWith('/library')}>
          {t('library')}
        </Link>
        {isAdmin && (
          <>
            <Link to="/users" current={path === '/users'}>
              {t('users')}
            </Link>
            <Link to="/audit" current={path === '/audit'}>
              {t('auditLog')}
            </Link>
            <Link to="/settings" current={path === '/settings'}>
              {t('settings')}
            </Link>
          </>
        )}
      </nav>
      <div className="topbar-end">
        <AccountMenu leave={() => void leave()} />
      </div>
    </header>
  );
}

function DrawingPage({ customerId, drawingId }: { customerId: string; drawingId: string }) {
  const t = useTranslate();
  const { status, open, net, dossier } = useStore(
    useShallow(({ status, open, net, dossier }) => ({ status, open, net, dossier })),
  );
  // Only the rack in the address when the page opens; after that the workspace keeps them the same.
  const load = useCallback(
    () => void open(customerId, drawingId, new URLSearchParams(window.location.search).get('rack')),
    [open, customerId, drawingId],
  );
  useEffect(load, [load]);
  if (status === 'missing') return <p className="empty-state">{t('pageNotFound')}</p>;
  if (status === 'failed') return <Failed retry={load} />;
  if (!net || dossier?.drawing.id !== drawingId) return <p className="empty-state">{t('loading')}</p>;
  return <Workspace net={net} dossier={dossier} />;
}

function CurrentPage() {
  const t = useTranslate();
  const path = usePath();
  const { isAdmin } = useRole();
  const local = useSession((s) => s.info?.authMode === 'local');
  const is = (pattern: string) => matchPath(pattern, path) !== null;
  const drawing = matchPath<'customerId' | 'drawingId'>('/c/:customerId/d/:drawingId', path);
  if (drawing) return <DrawingPage {...drawing} />;
  const customer = matchPath<'id'>('/c/:id', path);
  if (customer) return <CustomerFile key={customer.id} id={customer.id} />;
  const rack = matchPath<'id'>('/r/:id', path);
  if (rack) return <RackLink rackId={rack.id} />;
  if (is('/')) return <Customers />;
  if (is('/library')) return <Library />;
  if (is('/library/new')) return <ModelPage id={null} />;
  const model = matchPath<'id'>('/library/:id', path);
  if (model) return <ModelPage id={model.id} />;
  if (isAdmin && is('/users')) return <Users />;
  if (isAdmin && is('/audit')) return <Audit />;
  if (isAdmin && is('/settings')) return <SettingsPage />;
  if (local && is('/account')) return <Account />;
  return <p className="empty-state">{t('pageNotFound')}</p>;
}

export function App() {
  const t = useTranslate();
  const path = usePath();
  const { info, status, refresh } = useSessionStart();
  if (status === 'failed') return <Failed retry={() => void refresh()} />;
  if (!info) return <p className="empty-state">{t('loading')}</p>;
  if (info.authMode === 'local' && path === '/setup') return <SetUp />;
  if (!info.user) return <SignIn />;
  const preview =
    matchPath<'customerId'>('/c/:customerId/preview', path) ??
    matchPath<'customerId' | 'drawingId'>('/c/:customerId/preview/d/:drawingId', path);
  if (preview) return <Preview {...preview} />;
  return (
    <div className="app">
      <Header />
      <CurrentPage />
      <Notice />
    </div>
  );
}
