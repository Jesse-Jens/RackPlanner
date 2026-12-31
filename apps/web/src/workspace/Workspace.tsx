import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MessageKey } from '../i18n.ts';
import { Inspector } from '../panels/Inspector.tsx';
import { byName } from '../panels/PlacePanels.tsx';
import { navigate, useQuery } from '../router.ts';
import { RackView } from '../scene/RackView.tsx';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { Elevation } from '../views/Elevation.tsx';
import { OverviewMap } from '../views/OverviewMap.tsx';
import { SideView } from '../views/SideView.tsx';
import { CableTable, EndpointTable } from '../views/Tables.tsx';
import { ConflictDialog } from './ConflictDialog.tsx';
import { openRack, useView, VIEWS, type View, viewUrl } from './view.ts';

const VIEW_NAMES: Record<View, MessageKey> = {
  map: 'overview',
  rack: 'rack',
  cables: 'connections',
  endpoints: 'endpoints',
};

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
  const { canEdit } = useRole();
  if (!canEdit) return <span className="sync">{t('readOnly')}</span>;
  return (
    <span className={`sync sync--${sync}`} role="status" aria-label={t('status')}>
      {t(`sync_${sync}`, { n: waiting })}
    </span>
  );
}

function WorkspaceBar({ dossier, view }: { dossier: Dossier; view: View }) {
  const t = useTranslate();
  const { canEdit } = useRole();
  const { undoable, redoable, undo, redo } = useStore();
  return (
    <div className="workspace-bar">
      <nav aria-label={t('sections')}>
        {VIEWS.filter((v) => v !== 'rack' || dossier.racks.length > 0).map((v) => (
          <Link key={v} to={viewUrl(v)} current={view === v}>
            {t(VIEW_NAMES[v])}
          </Link>
        ))}
      </nav>
      <RackSwitcher dossier={dossier} />
      <div className="workspace-bar-end">
        {canEdit && (
          <>
            <button type="button" disabled={undoable.length === 0} onClick={undo}>
              {t('undo')}
            </button>
            <button type="button" disabled={redoable.length === 0} onClick={redo}>
              {t('redo')}
            </button>
          </>
        )}
        <SaveStatus />
      </div>
    </div>
  );
}

function RackSection({ net }: { net: NetworkIndex }) {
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
            onClick={() => setSide(side === 'front' ? 'rear' : 'front')}
          >
            {t('flip')}
          </button>
          <button type="button" onClick={() => requestCamera({ view: 'fit' })}>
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
        <RackView />
      </section>
    </>
  );
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input, textarea, select, dialog') !== null;

export function Workspace({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const view = useView();
  const conflict = useStore((s) => s.sync === 'conflict');
  useRackInAddress();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { draft, select, setDraft, undo, redo } = useStore.getState();
      if (typing(event.target)) return;
      if (event.key === 'Escape') return draft ? setDraft(null) : select(null);
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="workspace-page">
      <WorkspaceBar dossier={dossier} view={view} />
      <main className={view === 'rack' ? 'workspace' : 'workspace workspace--wide'}>
        {view === 'rack' ? (
          <RackSection net={net} />
        ) : (
          <section className="pane" aria-label={t(VIEW_NAMES[view])}>
            {view === 'map' && <OverviewMap net={net} dossier={dossier} />}
            {view === 'cables' && <CableTable />}
            {view === 'endpoints' && <EndpointTable />}
          </section>
        )}
        <aside className="pane pane--details" aria-label={t('details')}>
          <Inspector net={net} dossier={dossier} />
        </aside>
      </main>
      {conflict && <ConflictDialog />}
    </div>
  );
}
