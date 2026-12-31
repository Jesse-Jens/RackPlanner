import {
  checkPlacement,
  displayU,
  freeDepthAt,
  isPlaceable,
  type NetworkIndex,
  type PlacementIssue,
} from '@rackplanner/core';
import type { Device, Face, LibraryModel, Rack } from '@rackplanner/schema';
import { useState } from 'react';
import { useRole } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Issues, modelName } from './Issues.tsx';

function worst(issues: readonly PlacementIssue[]): 'ok' | PlacementIssue['severity'] {
  for (const severity of ['error', 'unverifiable', 'warning'] as const) {
    if (issues.some((i) => i.severity === severity)) return severity;
  }
  return 'ok';
}

const PLACEHOLDER_ID = 'new-device';

export function SlotPanel(props: {
  net: NetworkIndex;
  rack: Rack;
  devices: readonly Device[];
  u: number;
  side: Face;
}) {
  const { net, rack, devices, u, side } = props;
  const t = useTranslate();
  const { models, edit, select, setSide } = useStore();
  const { canEdit } = useRole();
  const [showAll, setShowAll] = useState(false);
  const [chosen, setChosen] = useState<LibraryModel | null>(null);
  const [name, setName] = useState('');

  const free = freeDepthAt(rack, devices, u, side);
  const title = t('freeAt', { u: displayU(rack, u), side: t(side) });
  const nameOfDevice = (id: string) => net.devices.get(id)?.name ?? '?';
  const other: Face = side === 'front' ? 'rear' : 'front';
  const lookOpposite = (
    <button
      type="button"
      className="link"
      onClick={() => {
        setSide(other);
        select({ kind: 'slot', rackId: rack.id, u, side: other });
      }}
    >
      {t('placeOpposite')}
    </button>
  );

  if (free.status === 'occupied') {
    return (
      <section>
        <h2>{title}</h2>
        <p>{t('occupiedBy', { name: nameOfDevice(free.byId) })}</p>
        {lookOpposite}
      </section>
    );
  }

  const candidates = models
    .filter((m) => m.definition.ears && m.definition.uHeight > 0)
    .map((model) => {
      const issues = checkPlacement(rack, devices, {
        id: PLACEHOLDER_ID,
        mount: side,
        positionU: u,
        shelfDeviceId: null,
        xMm: null,
        model: model.definition,
      });
      return { model, issues, verdict: worst(issues) };
    });
  const shown = candidates.filter((c) => showAll || isPlaceable(c.issues));

  return (
    <section>
      <h2>{title}</h2>
      {free.status === 'free' ? (
        <p>{t(free.oppositeId ? 'freeDepth' : 'freeDepthFull', { mm: free.maxDepthMm })}</p>
      ) : (
        <p className="issue issue--unverifiable">
          {t('freeDepthUnknown', { name: nameOfDevice(free.oppositeId) })}
        </p>
      )}
      {lookOpposite}
      <div className="section-head">
        <h3>{t('whatFits')}</h3>
        <label className="check">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          {t('showAll')}
        </label>
      </div>
      {shown.length === 0 && <p>{t('nothingFits')}</p>}
      <ul className="models">
        {shown.map(({ model, issues, verdict }) => {
          const { definition } = model;
          const open = chosen?.id === model.id;
          return (
            <li key={model.id} className={open ? 'is-open' : undefined}>
              <button
                type="button"
                disabled={verdict === 'error'}
                aria-expanded={open}
                onClick={() => {
                  setChosen(open ? null : model);
                  setName(open ? '' : definition.model);
                }}
              >
                <span>{modelName({ model: definition })}</span>
                <span className="model-size">
                  {definition.uHeight}U, {definition.depthMm ?? '?'} mm
                </span>
                <span className={`verdict verdict--${verdict}`}>{t(`verdict_${verdict}`)}</span>
              </button>
              {(open || showAll) && <Issues issues={issues} net={net} rack={rack} />}
              {open && canEdit && (
                <form
                  className="inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    let id = '';
                    const done = edit(
                      (e) => {
                        id = e.addDevice({
                          rackId: rack.id,
                          modelId: model.id,
                          name: name.trim(),
                          mount: side,
                          positionU: u,
                          model: definition,
                        }).id;
                      },
                      t('placed', { name: name.trim() }),
                    );
                    if (done) select({ kind: 'device', id });
                  }}
                >
                  <label>
                    {t('deviceName')}
                    <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
                  </label>
                  <button type="submit" className="primary" disabled={name.trim() === ''}>
                    {t('place')}
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
