import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MessageKey } from './i18n.ts';
import { Account } from './pages/Account.tsx';
import { Audit } from './pages/Audit.tsx';
import { SetUp, SignIn } from './pages/SignIn.tsx';
import { Users } from './pages/Users.tsx';
import { matchPath, usePath } from './router.ts';
import { RackView } from './scene/RackView.tsx';
import { useRole, useSession } from './session.ts';
import { useStore, useTranslate } from './store.ts';
import { Link } from './ui.tsx';
import { Elevation } from './views/Elevation.tsx';
import { Inspector } from './views/Inspector.tsx';
import { SideView } from './views/SideView.tsx';
import { CableTable, EndpointTable } from './views/Tables.tsx';

type Tab = 'elevation' | 'side' | 'cables' | 'endpoints';
const TABS: [Tab, MessageKey][] = [
  ['elevation', 'view2d'],
  ['side', 'sideView'],
  ['cables', 'cables'],
  ['endpoints', 'endpoints'],
];

function Header() {
  const t = useTranslate();
  const path = usePath();
  const { info, signOut } = useSession();
  const { isAdmin } = useRole();
  const { dossier, net, rackId, language, setLanguage } = useStore(
    useShallow(({ dossier, net, rackId, language, setLanguage }) => ({
      dossier,
      net,
      rackId,
      language,
      setLanguage,
    })),
  );
  const rack = rackId ? net?.racks.get(rackId) : undefined;
  const here = path === '/';
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        {info?.appName}
      </Link>
      {dossier && here && (
        <h1>
          {dossier.customer.name} <span>{dossier.drawing.name}</span> {rack && <strong>{rack.name}</strong>}
        </h1>
      )}
      <nav aria-label={t('mainMenu')}>
        <Link to="/" current={here}>
          {t('customers')}
        </Link>
        {isAdmin && (
          <>
            <Link to="/users" current={path === '/users'}>
              {t('users')}
            </Link>
            <Link to="/audit" current={path === '/audit'}>
              {t('auditLog')}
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
        {info?.authMode === 'local' && (
          <button type="button" className="link" onClick={() => void signOut()}>
            {t('signOut')}
          </button>
        )}
        {info?.authMode === 'cloudflare-access' && <a href="/cdn-cgi/access/logout">{t('signOut')}</a>}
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

export function Workspace() {
  const t = useTranslate();
  const { net, dossier, rackId, side, setSide, requestCamera } = useStore(
    useShallow(({ net, dossier, rackId, side, setSide, requestCamera }) => ({
      net,
      dossier,
      rackId,
      side,
      setSide,
      requestCamera,
    })),
  );
  const [tab, setTab] = useState<Tab>('elevation');
  const rack = rackId ? net?.racks.get(rackId) : undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') useStore.getState().select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!net || !dossier || !rack) return null;
  const devices = net.devicesByRack.get(rack.id) ?? [];
  return (
    <main className="workspace">
      <section className="pane pane--plan" aria-label={t('view2d')}>
        <div className="pane-bar" role="tablist">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
            >
              {t(label)}
            </button>
          ))}
        </div>
        {tab === 'elevation' && <Elevation rack={rack} devices={devices} />}
        {tab === 'side' && <SideView rack={rack} devices={devices} />}
        {tab === 'cables' && <CableTable />}
        {tab === 'endpoints' && <EndpointTable />}
      </section>
      <section className="pane pane--scene" aria-label={t('view3d')}>
        <div className="pane-bar">
          <span className="side-name" aria-live="polite">
            {t(side)}
          </span>
          <button
            type="button"
            className="primary"
            onClick={() => setSide(side === 'front' ? 'rear' : 'front')}
          >
            {t('flip')}
          </button>
          <button type="button" onClick={() => requestCamera({ view: 'fit' })}>
            {t('fit')}
          </button>
          <button type="button" onClick={() => requestCamera({ view: 'side' })}>
            {t('side')}
          </button>
        </div>
        <RackView />
      </section>
      <aside className="pane pane--details" aria-label={t('details')}>
        <Inspector net={net} dossier={dossier} rack={rack} devices={devices} />
      </aside>
    </main>
  );
}

function Home() {
  const t = useTranslate();
  const status = useStore((s) => s.status);
  const load = useStore((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);
  if (status === 'ready') return <Workspace />;
  if (status === 'failed') return <Failed retry={() => void load()} />;
  return <p className="empty-state">{t(status === 'empty' ? 'noCustomers' : 'loading')}</p>;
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
  if (is('/')) return <Home />;
  if (isAdmin && is('/users')) return <Users />;
  if (isAdmin && is('/audit')) return <Audit />;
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
