import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MessageKey } from '../i18n.ts';
import { Inspector } from '../panels/Inspector.tsx';
import { byName } from '../panels/PlacePanels.tsx';
import { navigate, useQuery } from '../router.ts';
import { RackView } from '../scene/RackView.tsx';
import { useCanEdit, useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { ChecksView } from '../views/ChecksView.tsx';
import { DesignView } from '../views/DesignView.tsx';
import { Elevation } from '../views/Elevation.tsx';
import { FilterBar } from '../views/FilterBar.tsx';
import { OverviewMap } from '../views/OverviewMap.tsx';
import { QuickEntry } from '../views/QuickEntry.tsx';
import { SideView } from '../views/SideView.tsx';
import { CableTable, EndpointTable } from '../views/Tables.tsx';
import { VlanView } from '../views/VlanView.tsx';
import { ConflictDialog } from './ConflictDialog.tsx';
import { DragGhost } from './DragGhost.tsx';
import { SearchDialog } from './SearchDialog.tsx';
import { ShortcutsDialog, useShortcuts } from './shortcuts.tsx';
import { openRack, useView, VIEWS, type View, viewUrl } from './view.ts';

const VIEW_NAMES: Record<View, MessageKey> = {
  map: 'overview',
  rack: 'rack',
  cables: 'connections',
  endpoints: 'endpoints',
  vlans: 'vlans',
  checks: 'checks',
  entry: 'entry',
  design: 'design',
};
/** These need the whole width, and nothing in them is selected in the drawing. */
const FULL_WIDTH: ReadonlySet<View> = new Set(['entry', 'design']);

/** Keeps the shown rack and the address the same, whichever of the two changes. */
function useRackInAddress() {
  const wanted = new URLSearchParams(useQuery()).get('rack');
  const { rackId, showRack } = useStore(useShallow(({ rackId, showRack }) => ({ rackId, showRack })));
  useEffect(() => {
    if (wanted) showRack(wanted);
  }, [wanted, showRack]);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (!rackId || query.get('rack') === rackId || !query.has('view')) return;
    query.set('rack', rackId);
    navigate(`${window.location.pathname}?${query}`, { replace: true });
  }, [rackId]);
}

function RackSwitcher({ dossier }: { dossier: Dossier }) {
  const t = useTranslate();
  const rackId = useStore((s) => s.rackId);
  if (dossier.racks.length === 0) return null;
  const groups = dossier.sites.toSorted(byName).flatMap((site) =>
    dossier.rooms
      .filter((room) => room.siteId === site.id)
      .toSorted(byName)
      .map((room) => {
        const rows = new Set(dossier.rackRows.filter((r) => r.roomId === room.id).map((r) => r.id));
        return {
          room,
          name: dossier.sites.length > 1 ? `${site.name} · ${room.name}` : room.name,
          racks: dossier.racks.filter((r) => rows.has(r.rowId)).toSorted(byName),
        };
      })
      .filter((g) => g.racks.length > 0),
  );
  return (
    <label>
      <span className="visually-hidden">{t('chooseRack')}</span>
      <select
        value={rackId ?? ''}
        onChange={(e) => {
          const { draft, select } = useStore.getState();
          // A cable that is being connected may well end in the other rack.
          if (!draft) select(null);
          openRack(e.target.value);
        }}
      >
        {groups.map((group) => (
          <optgroup key={group.room.id} label={group.name}>
            {group.racks.map((rack) => (
              <option key={rack.id} value={rack.id}>
                {rack.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

function SaveStatus() {
  const t = useTranslate();
  const sync = useStore((s) => s.sync);
  const waiting = useStore((s) => s.pending.length);
  const canEdit = useCanEdit();
  if (!canEdit) return <span className="sync">{t('readOnly')}</span>;
  return (
    <span className={`sync sync--${sync}`} role="status" aria-label={t('status')}>
      {t(`sync_${sync}`, { n: waiting })}
    </span>
  );
}

function WorkspaceBar({ net, dossier, view }: { net: NetworkIndex; dossier: Dossier; view: View }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const { undoable, redoable, undo, redo } = useStore();
  const [dialog, setDialog] = useState<'search' | 'keys' | null>(null);
  const sections = useRef<HTMLElement>(null);
  // On a phone the sections are one row that scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open section is marked in the page
  useEffect(() => {
    const open = sections.current?.querySelector('[aria-current]');
    open?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view]);
  const shown = VIEWS.filter(
    (v) =>
      (v !== 'rack' || dossier.racks.length > 0) && (v !== 'entry' || (canEdit && dossier.racks.length > 0)),
  );
  return (
    <div className="workspace-bar">
      <nav aria-label={t('sections')} ref={sections}>
        {shown.map((v, i) => (
          <Link key={v} to={viewUrl(v)} current={view === v} shortcut={String(i + 1)}>
            {t(VIEW_NAMES[v])}
          </Link>
        ))}
      </nav>
      <RackSwitcher dossier={dossier} />
      <button
        type="button"
        className="search-button"
        aria-keyshortcuts="/ Control+K"
        onClick={() => setDialog('search')}
      >
        {t('search')} <kbd>/</kbd>
      </button>
      <div className="workspace-bar-end">
        {canEdit && (
          <>
            <button
              type="button"
              aria-keyshortcuts="Control+Z"
              disabled={undoable.length === 0}
              onClick={undo}
            >
              {t('undo')}
            </button>
            <button
              type="button"
              aria-keyshortcuts="Control+Y Control+Shift+Z"
              disabled={redoable.length === 0}
              onClick={redo}
            >
              {t('redo')}
            </button>
          </>
        )}
        <SaveStatus />
        <button
          type="button"
          className="icon wide-only"
          aria-label={t('shortcuts')}
          title={t('shortcuts')}
          aria-keyshortcuts="?"
          onClick={() => setDialog('keys')}
        >
          ?
        </button>
      </div>
      {dialog === 'search' && <SearchDialog net={net} dossier={dossier} onClose={() => setDialog(null)} />}
      {dialog === 'keys' && <ShortcutsDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function RackSection({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const { rackId, side, setSide, requestCamera } = useStore(
    useShallow(({ rackId, side, setSide, requestCamera }) => ({ rackId, side, setSide, requestCamera })),
  );
  const [tab, setTab] = useState<'elevation' | 'side'>('elevation');
  const rack = net.racks.get(rackId ?? '');
  if (!rack) return <p className="empty-state">{t('noRacks')}</p>;
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const neighbours = [...net.racks.values()].filter((r) => r.rowId === rack.rowId).length;
  return (
    <>
      <section className="pane pane--plan" aria-label={t('view2d')}>
        <div className="pane-bar" role="tablist">
          {(['elevation', 'side'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
            >
              {t(key === 'elevation' ? 'view2d' : 'sideView')}
            </button>
          ))}
        </div>
        {tab === 'elevation' ? (
          <Elevation rack={rack} devices={devices} />
        ) : (
          <SideView rack={rack} devices={devices} />
        )}
      </section>
      <section className="pane pane--scene" aria-label={t('view3d')}>
        <div className="pane-bar">
          <span className="side-name" aria-live="polite">
            {t(side)}
          </span>
          <button
            type="button"
            className="primary"
            aria-keyshortcuts="F"
            onClick={() => setSide(side === 'front' ? 'rear' : 'front')}
          >
            {t('flip')}
          </button>
          <button type="button" aria-keyshortcuts="H" onClick={() => requestCamera({ view: 'fit' })}>
            {t('fit')}
          </button>
          {neighbours > 1 && (
            <button type="button" onClick={() => requestCamera({ view: 'row' })}>
              {t('wholeRow')}
            </button>
          )}
          <button type="button" onClick={() => requestCamera({ view: 'side' })}>
            {t('side')}
          </button>
        </div>
        <FilterBar net={net} dossier={dossier} />
        <RackView />
      </section>
    </>
  );
}

export function Workspace({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const wanted = useView();
  const view = wanted === 'entry' && !canEdit ? 'map' : wanted;
  const conflict = useStore((s) => s.sync === 'conflict');
  useRackInAddress();

  useShortcuts(canEdit);

  return (
    <div className="workspace-page">
      <WorkspaceBar net={net} dossier={dossier} view={view} />
      <main
        className={`workspace ${view === 'rack' ? '' : `workspace--${FULL_WIDTH.has(view) ? 'full' : 'wide'}`}`}
      >
        {view === 'rack' ? (
          <RackSection net={net} dossier={dossier} />
        ) : (
          <section className="pane" aria-label={t(VIEW_NAMES[view])}>
            {view === 'map' && <OverviewMap net={net} dossier={dossier} />}
            {view === 'cables' && <CableTable />}
            {view === 'endpoints' && <EndpointTable />}
            {view === 'vlans' && <VlanView net={net} dossier={dossier} />}
            {view === 'checks' && <ChecksView net={net} dossier={dossier} />}
            {view === 'entry' && <QuickEntry net={net} dossier={dossier} />}
            {view === 'design' && <DesignView net={net} dossier={dossier} />}
          </section>
        )}
        {!FULL_WIDTH.has(view) && (
          <aside className="pane pane--details" aria-label={t('details')}>
            <Inspector net={net} dossier={dossier} />
          </aside>
        )}
      </main>
      <DragGhost net={net} />
      {conflict && <ConflictDialog />}
    </div>
  );
}
