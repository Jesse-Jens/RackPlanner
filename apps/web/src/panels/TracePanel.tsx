import {
  cachedLayout,
  faceHeightMm,
  type NetworkIndex,
  type TraceHop,
  type TracePath,
} from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { configText, ownerName, roomName, visibleEnds } from '../describe.ts';
import { formatLength, NAMES, nameOf } from '../i18n.ts';
import { useShows, useStore, useTranslate } from '../store.ts';
import { DeviceFace } from '../views/DeviceFace.tsx';

type Step = { type: 'port'; portIds: string[] } | { type: 'cable'; cableId: string; lane: number };

/** Front and back of the same passive port read as one step. */
function toSteps(net: NetworkIndex, hops: readonly TraceHop[]): Step[] {
  const steps: Step[] = [];
  for (const hop of hops) {
    const last = steps.at(-1);
    if (hop.type === 'cable') steps.push({ type: 'cable', cableId: hop.cableId, lane: hop.lane });
    else if (last?.type === 'port' && net.ports.get(hop.portId)?.pairedPortId === last.portIds[0]) {
      last.portIds.push(hop.portId);
    } else steps.push({ type: 'port', portIds: [hop.portId] });
  }
  return steps;
}

function PortStep({ net, dossier, portIds }: { net: NetworkIndex; dossier: Dossier; portIds: string[] }) {
  const t = useTranslate();
  const shows = useShows();
  const { selection, language, select } = useStore();
  const port = net.ports.get(portIds[0] ?? '');
  if (!port) return null;
  const endpoint = net.endpoints.get(port.endpointId ?? '');
  const details: string[] = [];
  if (portIds.length > 1) details.push(t(endpoint ? 'throughOutlet' : 'throughPanel'));
  if (endpoint) {
    details.push(nameOf(NAMES.endpointKind, endpoint.kind, language));
    const room = roomName(dossier, endpoint.roomId);
    if (room) details.push(room);
    if (endpoint.ip) details.push(endpoint.ip);
  }
  const config = configText(net, dossier, port.id, t, language, shows);
  const transceiver = net.transceivers.get(port.id);
  if (transceiver) details.push(`${transceiver.kind.toUpperCase()}, ${transceiver.connector.toUpperCase()}`);
  if (config) details.push(config);
  const current = selection?.kind === 'port' && portIds.includes(selection.id);
  return (
    <li className={`step step--port ${current ? 'is-current' : ''}`}>
      <button type="button" onClick={() => select({ kind: 'port', id: port.id })}>
        <strong>{ownerName(net, port)}</strong>
        {!endpoint && <span className="step-port">{port.name}</span>}
        <small>{details.join(' · ')}</small>
      </button>
    </li>
  );
}

function CableStep({ net, cableId, lane }: { net: NetworkIndex; cableId: string; lane: number }) {
  const t = useTranslate();
  const { selection, language, select } = useStore();
  const cable = net.cables.get(cableId);
  if (!cable) return null;
  const length = cable.lengthMm
    ? `${formatLength(cable.lengthMm, language)} (${nameOf(NAMES.lengthSource, cable.lengthSource, language)})`
    : `${t('length').toLowerCase()} ${nameOf(NAMES.lengthSource, 'unknown', language)}`;
  const details = [
    nameOf(NAMES.cableKind, cable.kind, language),
    length,
    `${nameOf(NAMES.cableStatus, cable.status, language)}`,
  ];
  if (cable.kind === 'dac-breakout') details.push(`${t('lane')} ${lane}`);
  const current = selection?.kind === 'cable' && selection.id === cableId;
  return (
    <li
      className={`step step--cable ${current ? 'is-current' : ''}`}
      style={{ '--cable': cable.color } as React.CSSProperties}
    >
      <button type="button" onClick={() => select({ kind: 'cable', id: cableId })}>
        <span className="step-label">{cable.label || '–'}</span>
        <small>{details.join(' · ')}</small>
      </button>
    </li>
  );
}

function PathSteps({ net, dossier, path }: { net: NetworkIndex; dossier: Dossier; path: TracePath }) {
  const t = useTranslate();
  const { showEndpoints } = useShows();
  const problem = path.ends.map((e) => e.reason).find((r) => r === 'open' || r === 'unknown' || r === 'loop');
  return (
    <>
      <ol className="steps">
        {toSteps(net, path.hops).map((step) =>
          step.type === 'port' ? (
            <PortStep key={step.portIds[0]} net={net} dossier={dossier} portIds={step.portIds} />
          ) : (
            <CableStep
              key={`${step.cableId}|${step.lane}`}
              net={net}
              cableId={step.cableId}
              lane={step.lane}
            />
          ),
        )}
      </ol>
      {(problem === 'open' || problem === 'unknown' || problem === 'loop') && (
        <p className="path-end">
          {t(problem === 'unknown' && !showEndpoints ? 'end_hidden' : `end_${problem}`)}
        </p>
      )}
    </>
  );
}

/** A close-up of the device around one port. */
function EndView({ net, portId }: { net: NetworkIndex; portId: string }) {
  const t = useTranslate();
  const requestCamera = useStore((s) => s.requestCamera);
  const port = net.ports.get(portId);
  const device = net.devices.get(port?.deviceId ?? '');
  const placed = device && cachedLayout(device.model).ports.find((p) => p.key === port?.modelKey);
  if (!port || !device || !placed) return null;
  const width = 104;
  const left = placed.xMm - width / 2;
  const height = faceHeightMm(device.model);
  return (
    <figure className="end-view">
      <svg viewBox={`${left} ${-1} ${width} ${height + 2}`} aria-hidden="true">
        <DeviceFace device={device} face={placed.face} fromX={left} toX={left + width} />
      </svg>
      <figcaption>
        <span>
          <strong>{device.name}</strong> {port.name}
        </span>
        <button type="button" className="link" onClick={() => requestCamera({ view: 'port', portId })}>
          {t('showInRack')}
        </button>
      </figcaption>
    </figure>
  );
}

export function TracePanel({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const trace = useStore((s) => s.trace);
  if (!trace) return null;
  const { paths, gateway } = trace;
  const first = paths[0];
  const reachesDevice = paths.some((p) =>
    p.ends.some((e) => e.reason === 'device' && net.ports.get(e.portId ?? '')?.function === 'network'),
  );
  return (
    <>
      {first && visibleEnds(net, first).length > 0 && (
        <section>
          <h3>{t('bothEnds')}</h3>
          <div className="end-views">
            {visibleEnds(net, first).map((id) => (
              <EndView key={id} net={net} portId={id} />
            ))}
          </div>
        </section>
      )}
      <section>
        <h3>{t('path')}</h3>
        {paths.map((path) => (
          <PathSteps key={JSON.stringify(path.hops)} net={net} dossier={dossier} path={path} />
        ))}
      </section>
      {gateway && gateway.segments.length > 0 && (
        <section>
          <h3>{t('pathToGateway')}</h3>
          {gateway.segments.map((path) => (
            <PathSteps key={JSON.stringify(path.hops)} net={net} dossier={dossier} path={path} />
          ))}
        </section>
      )}
      {reachesDevice && !gateway && <p className="path-end">{t('noGateway')}</p>}
    </>
  );
}
