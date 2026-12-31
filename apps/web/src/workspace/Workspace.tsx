import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { Inspector } from '../panels/Inspector.tsx';
import { useCanEdit, useStore, useTranslate } from '../store.ts';
import { ChecksView } from '../views/ChecksView.tsx';
import { DesignView } from '../views/DesignView.tsx';
import { OverviewMap } from '../views/OverviewMap.tsx';
import { QuickEntry } from '../views/QuickEntry.tsx';
import { CableTable, EndpointTable } from '../views/Tables.tsx';
import { VlanView } from '../views/VlanView.tsx';
import {
  RackSwitcher,
  SearchButton,
  Sections,
  ShortcutsButton,
  useRackInAddress,
  VIEW_NAMES,
} from './bar.tsx';
import { ConflictDialog } from './ConflictDialog.tsx';
import { DragGhost } from './DragGhost.tsx';
import { RackSection } from './RackSection.tsx';
import { useShortcuts } from './shortcuts.tsx';
import { useView, VIEWS, type View } from './view.ts';

/** These need the whole width, and nothing in them is selected in the drawing. */
const FULL_WIDTH: ReadonlySet<View> = new Set(['entry', 'design']);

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
  const shown = VIEWS.filter(
    (v) =>
      (v !== 'rack' || dossier.racks.length > 0) && (v !== 'entry' || (canEdit && dossier.racks.length > 0)),
  );
  return (
    <div className="workspace-bar">
      <Sections shown={shown} view={view} />
      <RackSwitcher dossier={dossier} />
      <SearchButton net={net} dossier={dossier} />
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
        <ShortcutsButton />
      </div>
    </div>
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
