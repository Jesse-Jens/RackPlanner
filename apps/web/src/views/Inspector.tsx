import {
  checkPlacement,
  displayU,
  freeDepthAt,
  isPlaceable,
  type NetworkIndex,
  type PlacementIssue,
  uRange,
} from '@rackplanner/core';
import type { Device, Dossier, Face, LibraryModel, Mount, Rack } from '@rackplanner/schema';
import { useState } from 'react';
import { issueText } from '../describe.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { useStore, useTranslate } from '../store.ts';
import { TracePanel } from './TracePanel.tsx';

const modelName = (d: Pick<Device, 'model'>) => `${d.model.vendor} ${d.model.model}`.trim();

function worst(issues: readonly PlacementIssue[]): 'ok' | PlacementIssue['severity'] {
  for (const severity of ['error', 'unverifiable', 'warning'] as const) {
    if (issues.some((i) => i.severity === severity)) return severity;
  }
  return 'ok';
}

function Issues({ issues, net, rack }: { issues: readonly PlacementIssue[]; net: NetworkIndex; rack: Rack }) {
  const t = useTranslate();
  if (issues.length === 0) return null;
  return (
    <ul className="issues">
      {issues.map((issue) => (
        <li
          key={`${issue.code}|${'otherId' in issue ? issue.otherId : ''}`}
          className={`issue issue--${issue.severity}`}
        >
          {issueText(issue, net, rack, t)}
        </li>
      ))}
    </ul>
  );
}

const PLACEHOLDER_ID = 'new-device';

function SlotPanel(props: {
  net: NetworkIndex;
  rack: Rack;
  devices: readonly Device[];
  u: number;
  side: Face;
}) {
  const { net, rack, devices, u, side } = props;
  const t = useTranslate();
  const { models, busy, language, select, setSide } = useStore();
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
              {open && (
                <form
                  className="inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void useStore.getState().place({ modelId: model.id, name, mount: side, positionU: u });
                  }}
                >
                  <label>
                    {t('deviceName')}
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      maxLength={120}
                      lang={language}
                    />
                  </label>
                  <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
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

function MoveForm(props: { net: NetworkIndex; rack: Rack; devices: readonly Device[]; device: Device }) {
  const { net, rack, devices, device } = props;
  const t = useTranslate();
  const { busy, language, move } = useStore();
  const [position, setPosition] = useState(displayU(rack, device.positionU ?? 1));
  const [mount, setMount] = useState<Mount>(device.mount);
  // The conversion between shown and stored U is its own inverse.
  const positionU = displayU(rack, position);
  const issues = Number.isInteger(position)
    ? checkPlacement(rack, devices, { ...device, mount, positionU })
    : [];
  const unchanged = positionU === device.positionU && mount === device.mount;
  if (device.mount === 'shelf') return null;
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        void move(device.id, mount, positionU);
      }}
    >
      <label>
        {t('position')}
        <input
          type="number"
          min={1}
          max={rack.heightU}
          value={Number.isNaN(position) ? '' : position}
          onChange={(e) => setPosition(e.target.valueAsNumber)}
          required
        />
      </label>
      <label>
        {t('mount')}
        <select value={mount} onChange={(e) => setMount(e.target.value as Mount)}>
          {(['front', 'rear', 'both'] as const).map((m) => (
            <option key={m} value={m}>
              {nameOf(NAMES.mount, m, language)}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="primary" disabled={busy || unchanged || !isPlaceable(issues)}>
        {t('move')}
      </button>
      {!unchanged && <Issues issues={issues} net={net} rack={rack} />}
    </form>
  );
}

function DevicePanel(props: { net: NetworkIndex; rack: Rack; devices: readonly Device[]; device: Device }) {
  const { net, rack, devices, device } = props;
  const t = useTranslate();
  const { busy, language, remove, requestCamera } = useStore();
  const [confirming, setConfirming] = useState<number | null>(null);
  const { model } = device;
  const ports = net.portsByOwner.get(device.id) ?? [];
  const ends = ports.flatMap((p) => net.endByPort.get(p.id) ?? []);
  const cableCount = new Set(ends.map((e) => e.cableId)).size;
  const range = uRange(device);
  const shownRange =
    range && [displayU(rack, range.low), displayU(rack, range.high)].toSorted((a, b) => a - b);
  const facts: [string, React.ReactNode][] = [
    [t('model'), modelName(device)],
    [
      t('position'),
      shownRange ? `U${shownRange[0] === shownRange[1] ? shownRange[0] : shownRange.join('-')}` : '–',
    ],
    [t('mount'), nameOf(NAMES.mount, device.mount, language)],
    [
      t('depth'),
      model.depthMm === null
        ? t('depthUnknown')
        : `${model.depthMm} mm${model.depthSource === 'estimate' ? `, ${t('estimated')}` : ''}`,
    ],
  ];
  if (ports.length > 0) facts.push([t('portsInUse'), `${ends.length} / ${ports.length}`]);
  if (device.managementIp)
    facts.push([
      t('ip'),
      <span key="ip" className="mono">
        {device.managementIp}
      </span>,
    ]);
  if (device.mac)
    facts.push([
      t('mac'),
      <span key="mac" className="mono">
        {device.mac}
      </span>,
    ]);
  return (
    <section>
      <h2>{device.name}</h2>
      {model.layoutStatus === 'approximate' && <p className="tag">{t('approximateLayout')}</p>}
      <dl className="facts">
        {facts.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Issues issues={checkPlacement(rack, devices, device)} net={net} rack={rack} />
      <MoveForm
        key={`${device.positionU}|${device.mount}`}
        net={net}
        rack={rack}
        devices={devices}
        device={device}
      />
      <div className="actions">
        <button type="button" onClick={() => requestCamera({ view: 'selection' })}>
          {t('zoomSelection')}
        </button>
        {confirming === null ? (
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={async () => {
              if (cableCount > 0) return setConfirming(cableCount);
              // Someone else may have connected a cable in the meantime.
              const failure = await remove(device.id, false);
              if (failure?.error === 'has_cables') setConfirming(failure.cableIds.length);
            }}
          >
            {t('remove')}
          </button>
        ) : (
          <div className="confirm" role="alert">
            <p>{confirming === 1 ? t('hasCablesOne') : t('hasCables', { n: confirming })}</p>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void remove(device.id, true)}
            >
              {confirming === 1 ? t('removeWithCablesOne') : t('removeWithCables', { n: confirming })}
            </button>
            <button type="button" onClick={() => setConfirming(null)}>
              {t('cancel')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export function Inspector(props: {
  net: NetworkIndex;
  dossier: Dossier;
  rack: Rack;
  devices: readonly Device[];
}) {
  const { net, dossier, rack, devices } = props;
  const t = useTranslate();
  const { selection, requestCamera, select } = useStore();
  if (!selection) return <p className="empty-state">{t('nothingSelected')}</p>;
  if (selection.kind === 'slot') {
    return (
      <SlotPanel
        key={`${selection.u}|${selection.side}`}
        net={net}
        rack={rack}
        devices={devices}
        u={selection.u}
        side={selection.side}
      />
    );
  }
  if (selection.kind === 'device') {
    const device = net.devices.get(selection.id);
    return device ? (
      <DevicePanel key={device.id} net={net} rack={rack} devices={devices} device={device} />
    ) : null;
  }
  return (
    <>
      <div className="actions">
        <button type="button" onClick={() => requestCamera({ view: 'selection' })}>
          {t('zoomSelection')}
        </button>
        <button type="button" onClick={() => select(null)}>
          {t('clear')}
        </button>
      </div>
      <TracePanel net={net} dossier={dossier} />
    </>
  );
}
