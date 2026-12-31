import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import type { MessageKey } from '@rackplanner/text';
import { type ReactNode, useEffect } from 'react';
import { Inspector } from '../panels/Inspector.tsx';
import { navigate } from '../router.ts';
import { useSession } from '../session.ts';
import { Failed, Notice } from '../shell.tsx';
import { type Shows, useShows, useStore, useTranslate } from '../store.ts';
import { Link, Problem } from '../ui.tsx';
import { useDownload } from '../views/FilesTab.tsx';
import { OverviewMap } from '../views/OverviewMap.tsx';
import { CableTable, EndpointTable } from '../views/Tables.tsx';
import { VlanView } from '../views/VlanView.tsx';
import {
  RackSwitcher,
  SearchButton,
  Sections,
  ShortcutsButton,
  useRackInAddress,
  VIEW_NAMES,
} from '../workspace/bar.tsx';
import { RackSection } from '../workspace/RackSection.tsx';
import { useShortcuts } from '../workspace/shortcuts.tsx';
import { useView, type View } from '../workspace/view.ts';
import { useLiveView, type ViewMeta } from './live.ts';
import { usePresentation } from './presentation.ts';

/**
 * What a customer sees of one dossier. Staff open the same page with "view as customer", so there is
 * nothing in here that depends on who is looking.
 */
export function ViewPage(props: {
  customerId: string;
  designId: string | null;
  /** Address of the current drawing of this dossier. */
  base: string;
  /** Between the top of the page and the drawing. */
  banner?: ReactNode;
  /** At the end of the top bar: the menu of the account. */
  menu?: ReactNode;
}) {
  const { customerId, designId, base, banner, menu } = props;
  const t = useTranslate();
  const { status, live, meta } = useLiveView(customerId, designId);
  const { net, dossier } = useStore();
  const presentation = usePresentation();
  const drawingUrl = (id: string | null) => (id ? `${base}/d/${encodeURIComponent(id)}` : base);

  if (status === 'failed' || status === 'gone' || !meta || !net || !dossier) {
    return (
      <div className="app">
        <div>
          <header className="topbar">
            <Brand />
            <div className="topbar-end">{menu}</div>
          </header>
          {banner}
        </div>
        {status === 'failed' ? (
          <Failed retry={() => window.location.reload()} />
        ) : status === 'gone' ? (
          <div className="empty-state">
            <p>{t(designId ? 'designGone' : 'viewGone')}</p>
            {designId && <Link to={base}>{t('toCurrent')}</Link>}
          </div>
        ) : (
          <p className="empty-state">{t('loading')}</p>
        )}
      </div>
    );
  }
  return (
    <div className="app">
      <div className="view-head">
        {!presentation.on && (
          <header className="topbar topbar--view">
            <Brand />
            <h1>{meta.customer.name}</h1>
            <DrawingChoice meta={meta} open={(id) => navigate(drawingUrl(id) + window.location.search)} />
            <div className="topbar-end">
              <Freshness meta={meta} live={live} />
              {menu}
            </div>
          </header>
        )}
        {banner}
      </div>
      <ViewWorkspace net={net} dossier={dossier} meta={meta} presentation={presentation} />
      <Notice />
    </div>
  );
}

function Brand() {
  const appName = useSession((s) => s.info?.appName);
  return <span className="brand">{appName}</span>;
}

/** Only there when a design was shared. Which of the two is open is always said in words. */
function DrawingChoice({ meta, open }: { meta: ViewMeta; open: (designId: string | null) => void }) {
  const t = useTranslate();
  const { drawing, designs } = meta;
  const isDesign = drawing.kind === 'design';
  if (designs.length === 0 && !isDesign) return null;
  return (
    <label className="drawing-choice">
      <span className="visually-hidden">{t('chooseDrawing')}</span>
      <select value={isDesign ? drawing.id : ''} onChange={(e) => open(e.target.value || null)}>
        <option value="">{t('currentNetwork')}</option>
        {designs.map((d) => (
          <option key={d.id} value={d.id}>
            {t('designNamed', { name: d.name })}
          </option>
        ))}
      </select>
    </label>
  );
}

function Freshness({ meta, live }: { meta: ViewMeta; live: boolean }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const at = new Date(meta.updatedAt).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <p className="freshness">
      <span>{t('updatedOn', { at })}</span>
      <span role="status" className={`live ${live ? 'live--on' : ''}`} title={t('liveHint')}>
        {t(live ? 'live' : 'reconnecting')}
      </span>
    </p>
  );
}

const pdfUrl = ({ customer, drawing }: ViewMeta, language: string) => {
  const design = drawing.kind === 'design' ? `/designs/${encodeURIComponent(drawing.id)}` : '';
  return `/view/${encodeURIComponent(customer.id)}${design}/documentation.pdf?language=${language}`;
};

const sectionsFor = ({ showEndpoints, showVlans, showPortConfig }: Shows, dossier: Dossier): View[] => [
  'map',
  ...(dossier.racks.length > 0 ? (['rack'] as const) : []),
  'cables',
  ...(showEndpoints ? (['endpoints'] as const) : []),
  ...(showVlans || showPortConfig ? (['vlans'] as const) : []),
];

function ViewWorkspace(props: {
  net: NetworkIndex;
  dossier: Dossier;
  meta: ViewMeta;
  presentation: ReturnType<typeof usePresentation>;
}) {
  const { net, dossier, meta, presentation } = props;
  const t = useTranslate();
  const shows = useShows();
  const wanted = useView();
  const sections = sectionsFor(shows, dossier);
  const view = sections.includes(wanted) ? wanted : 'map';
  const { busy, problem, start } = useDownload();
  const language = useStore((s) => s.language);
  const names: Partial<Record<View, MessageKey>> = shows.showVlans ? {} : { vlans: 'ports' };
  useRackInAddress();
  useShortcuts(false);
  // The person has to know which drawing is on the screen, also when the top bar is gone.
  const title = `${meta.customer.name}${meta.drawing.kind === 'design' ? `, ${t('designNamed', { name: meta.drawing.name })}` : ''}`;
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = useSession.getState().info?.appName ?? '';
    };
  }, [title]);

  return (
    <div className="workspace-page">
      <div className="workspace-bar">
        {presentation.on && <strong className="presenting-title">{title}</strong>}
        <Sections shown={sections} view={view} names={names} />
        <RackSwitcher dossier={dossier} />
        <SearchButton net={net} dossier={dossier} />
        <div className="workspace-bar-end">
          {shows.allowPdf && !presentation.on && (
            <button type="button" disabled={busy !== null} onClick={() => void start(pdfUrl(meta, language))}>
              {t(busy ? 'making' : 'downloadPdf')}
            </button>
          )}
          <button type="button" onClick={presentation.on ? presentation.stop : presentation.start}>
            {t(presentation.on ? 'stopPresenting' : 'present')}
          </button>
          <ShortcutsButton />
        </div>
      </div>
      <Problem>{problem && t(problem)}</Problem>
      <main className={`workspace ${view === 'rack' ? '' : 'workspace--wide'}`}>
        {view === 'rack' ? (
          <RackSection net={net} dossier={dossier} />
        ) : (
          <section className="pane" aria-label={t(names[view] ?? VIEW_NAMES[view])}>
            {view === 'map' && <OverviewMap net={net} dossier={dossier} />}
            {view === 'cables' && <CableTable />}
            {view === 'endpoints' && <EndpointTable />}
            {view === 'vlans' && <VlanView net={net} dossier={dossier} />}
          </section>
        )}
        <aside className="pane pane--details" aria-label={t('details')}>
          <Inspector net={net} dossier={dossier} />
        </aside>
      </main>
    </div>
  );
}
