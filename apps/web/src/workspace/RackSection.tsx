import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { RackView } from '../scene/RackView.tsx';
import { useStore, useTranslate } from '../store.ts';
import { Elevation } from '../views/Elevation.tsx';
import { FilterBar } from '../views/FilterBar.tsx';
import { SideView } from '../views/SideView.tsx';

/** One rack in 2D and 3D, the same for staff and customers. */
export function RackSection({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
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
