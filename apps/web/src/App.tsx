import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MessageKey } from './i18n.ts';
import { RackView } from './scene/RackView.tsx';
import { useStore, useTranslate } from './store.ts';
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
  const { info, dossier, net, rackId, language, setLanguage } = useStore(
    useShallow(({ info, dossier, net, rackId, language, setLanguage }) => ({
      info,
      dossier,
      net,
      rackId,
      language,
      setLanguage,
    })),
  );
  const rack = rackId ? net?.racks.get(rackId) : undefined;
  return (
    <header className="topbar">
      <span className="brand">{info?.appName}</span>
      {dossier && (
        <h1>
          {dossier.customer.name} <span>{dossier.drawing.name}</span> {rack && <strong>{rack.name}</strong>}
        </h1>
      )}
      <div className="topbar-end">
        {info && (
          <span className="user" title={t('developmentUser')}>
            {info.user.name}
          </span>
        )}
        <label>
          <span className="visually-hidden">{t('language')}</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value === 'en' ? 'en' : 'nl')}>
            <option value="nl">Nederlands</option>
            <option value="en">English</option>
          </select>
        </label>
        {info && (
          <a href={info.sourceUrl} rel="noreferrer" target="_blank">
            {t('source')}
          </a>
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

export function Workspace() {
  const t = useTranslate();
  const { net, dossier, rackId, side, setSide, requestCamera, language } = useStore(
    useShallow(({ net, dossier, rackId, side, setSide, requestCamera, language }) => ({
      net,
      dossier,
      rackId,
      side,
      setSide,
      requestCamera,
      language,
    })),
  );
  const [tab, setTab] = useState<Tab>('elevation');
  const rack = rackId ? net?.racks.get(rackId) : undefined;

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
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

export function App() {
  const t = useTranslate();
  const status = useStore((s) => s.status);
  const load = useStore((s) => s.load);
  const appName = useStore((s) => s.info?.appName);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (appName) document.title = appName;
  }, [appName]);
  return (
    <div className="app">
      <Header />
      {status === 'loading' && <p className="empty-state">{t('loading')}</p>}
      {status === 'empty' && <p className="empty-state">{t('noCustomers')}</p>}
      {status === 'failed' && (
        <div className="empty-state">
          <p>{t('loadFailed')}</p>
          <button type="button" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      )}
      {status === 'ready' && <Workspace />}
      <Notice />
    </div>
  );
}
