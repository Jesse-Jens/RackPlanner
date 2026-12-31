import { useCallback, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Account } from './pages/Account.tsx';
import { Audit } from './pages/Audit.tsx';
import { CustomerFile } from './pages/CustomerFile.tsx';
import { Customers } from './pages/Customers.tsx';
import { Library } from './pages/Library.tsx';
import { ModelPage } from './pages/ModelBuilder.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SetUp, SignIn } from './pages/SignIn.tsx';
import { Users } from './pages/Users.tsx';
import { allQueues } from './queue-db.ts';
import { matchPath, usePath } from './router.ts';
import { useRole, useSession } from './session.ts';
import { useStore, useTranslate } from './store.ts';
import { Link } from './ui.tsx';
import { DrawingTag } from './views/Drawings.tsx';
import { Workspace } from './workspace/Workspace.tsx';

function Header() {
  const t = useTranslate();
  const path = usePath();
  const { info, signOut } = useSession();
  const { isAdmin } = useRole();
  const { dossier, language, setLanguage } = useStore(
    useShallow(({ dossier, language, setLanguage }) => ({ dossier, language, setLanguage })),
  );
  const leave = async () => {
    const waiting = (await allQueues().catch(() => [])).reduce((sum, q) => sum + q.commands.length, 0);
    if (waiting === 0 || window.confirm(t('signOutUnsent', { n: waiting }))) await signOut();
  };
  const here = path.startsWith('/c/');
  const inDrawing = matchPath('/c/:customerId/d/:drawingId', path) !== null;
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        {info?.appName}
      </Link>
      {dossier && inDrawing && (
        <h1>
          <Link to={`/c/${dossier.customer.id}`}>{dossier.customer.name}</Link>{' '}
          <span>{dossier.drawing.name}</span>
          <DrawingTag drawing={dossier.drawing} />
        </h1>
      )}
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
        {info?.authMode === 'local' ? (
          <Link to="/account" current={path === '/account'}>
            {info.user?.name}
          </Link>
        ) : (
          <span className="user" title={info?.authMode === 'development' ? t('developmentUser') : undefined}>
            {info?.user?.name}
          </span>
        )}
        <label>
          <span className="visually-hidden">{t('language')}</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value === 'en' ? 'en' : 'nl')}>
            <option value="nl">Nederlands</option>
            <option value="en">English</option>
          </select>
        </label>
        <a href={info?.sourceUrl} rel="noreferrer" target="_blank">
          {t('source')}
        </a>
        {info && info.authMode !== 'development' && (
          <button type="button" className="link" onClick={() => void leave()}>
            {t('signOut')}
          </button>
        )}
      </div>
    </header>
  );
}

function Notice() {
  const notice = useStore((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      if (useStore.getState().notice?.id === notice.id) useStore.setState({ notice: null });
    }, 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div className="notices" role="status">
      {notice && <p className={`notice notice--${notice.tone}`}>{notice.text}</p>}
    </div>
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

function Failed({ retry }: { retry: () => void }) {
  const t = useTranslate();
  return (
    <div className="empty-state">
      <p>{t('loadFailed')}</p>
      <button type="button" onClick={retry}>
        {t('retry')}
      </button>
    </div>
  );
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
  const { info, status, refresh } = useSession();
  const language = useStore((s) => s.language);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (info) document.title = info.appName;
    document.documentElement.lang = language;
  }, [info, language]);

  if (status === 'failed') return <Failed retry={() => void refresh()} />;
  if (!info) return <p className="empty-state">{t('loading')}</p>;
  if (info.authMode === 'local' && path === '/setup') return <SetUp />;
  if (!info.user) return <SignIn />;
  return (
    <div className="app">
      <Header />
      <CurrentPage />
      <Notice />
    </div>
  );
}
