import { CABLE_KINDS, type CableKind, type Port, type PortType, type Transceiver } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';
import type { Severity } from './placement.ts';
import { PORT_SPECS } from './port-specs.ts';
import type { TracePath } from './trace.ts';

export type ConnectionIssue = {
  code:
    | 'same_port'
    | 'port_in_use'
    | 'too_many_ends'
    | 'plug_does_not_fit'
    | 'power_direction'
    | 'transceiver_unknown'
    | 'transceiver_connector'
    | 'transceiver_fiber'
    | 'transceiver_mismatch'
    | 'fiber_mix'
    | 'unusual_combination';
  severity: Severity;
  portId: string | null;
};

export interface ConnectionEnd {
  port: Pick<Port, 'id' | 'portType' | 'function'>;
  transceiver: Pick<Transceiver, 'kind' | 'connector'> | null;
  /** True when another cable is already plugged in. */
  inUse?: boolean;
}

export const isFiber = (kind: CableKind) => kind.startsWith('fiber-');
export const isCopper = (kind: CableKind) => kind.startsWith('cat');
export const isPower = (kind: CableKind) => kind.startsWith('power-');

const SFP: ReadonlySet<PortType> = new Set(['sfp', 'sfp+', 'sfp28', 'sfp56']);
const QSFP: ReadonlySet<PortType> = new Set(['qsfp+', 'qsfp28', 'qsfp56', 'qsfp-dd']);
/** Plugs of these two are different, so a cable between them needs two kinds of ends. */
const cageOf = (type: PortType) => (SFP.has(type) ? 'sfp' : QSFP.has(type) ? 'qsfp' : type);

/** Does whatever is plugged into one also fit into the other? */
export const sameConnector = (a: PortType, b: PortType) => cageOf(a) === cageOf(b);

const POWER_PORTS: Partial<Record<CableKind, [PortType, PortType]>> = {
  'power-c13-c14': ['c13', 'c14'],
  'power-c19-c20': ['c19', 'c20'],
  'power-schuko-c13': ['schuko', 'c14'],
};

type Fit = 'yes' | 'unusual' | 'no';

function fits(kind: CableKind, end: ConnectionEnd): Fit {
  const type = end.port.portType;
  const family = PORT_SPECS[type].family;
  if (kind === 'power-other') return family === 'power' ? 'yes' : 'no';
  if (isPower(kind)) return POWER_PORTS[kind]?.includes(type) ? 'yes' : 'no';
  if (family === 'power') return 'no';
  if (family === 'other') return kind === 'other' ? 'yes' : 'unusual';
  if (isCopper(kind)) {
    if (type === 'rj45' || type === 'idc') return 'yes';
    if (type === 'console-rj45') return 'unusual';
    return SFP.has(type) ? 'yes' : 'no';
  }
  if (isFiber(kind)) return family === 'fiber' || family === 'cage' ? 'yes' : 'no';
  switch (kind) {
    case 'dac':
    case 'dac-breakout':
      return family === 'cage' ? 'yes' : 'no';
    case 'console':
      return family === 'console' || family === 'usb' || type === 'rj45' ? 'yes' : 'no';
    case 'usb':
      return family === 'usb' || type === 'console-usb' ? 'yes' : 'no';
    default:
      return 'unusual';
  }
}

/** A cage only takes glass or copper through a transceiver that has the right connector and light source. */
function checkTransceiver(kind: CableKind, end: ConnectionEnd): ConnectionIssue[] {
  if (PORT_SPECS[end.port.portType].family !== 'cage' || !(isFiber(kind) || isCopper(kind))) return [];
  const portId = end.port.id;
  const module = end.transceiver;
  if (!module) return [{ code: 'transceiver_unknown', severity: 'unverifiable', portId }];
  if ((module.connector === 'rj45') !== isCopper(kind)) {
    return [{ code: 'transceiver_connector', severity: 'error', portId }];
  }
  const singleMode = kind === 'fiber-os2';
  if (module.kind === 'sr' && singleMode) return [{ code: 'transceiver_fiber', severity: 'error', portId }];
  if (isFiber(kind) && module.kind !== 'sr' && !singleMode) {
    return [{ code: 'transceiver_fiber', severity: 'warning', portId }];
  }
  return [];
}

function checkCages(kind: CableKind, a: ConnectionEnd, bs: readonly ConnectionEnd[]): ConnectionIssue[] {
  if (kind === 'dac-breakout') {
    const ok = cageOf(a.port.portType) !== 'sfp' && bs.every((b) => SFP.has(b.port.portType));
    return ok ? [] : [{ code: 'plug_does_not_fit', severity: 'error', portId: a.port.id }];
  }
  const b = bs[0];
  if (kind !== 'dac' || !b) return [];
  if (cageOf(a.port.portType) !== cageOf(b.port.portType)) {
    return [{ code: 'plug_does_not_fit', severity: 'error', portId: b.port.id }];
  }
  return a.port.portType === b.port.portType
    ? []
    : [{ code: 'unusual_combination', severity: 'warning', portId: b.port.id }];
}

function transceiversMatch(a: ConnectionEnd['transceiver'], b: ConnectionEnd['transceiver']): boolean {
  if (!a || !b) return true;
  if (a.kind === 'bx-u') return b.kind === 'bx-d';
  if (a.kind === 'bx-d') return b.kind === 'bx-u';
  return a.kind === b.kind;
}

/** Can this cable be plugged in here? Errors must be refused, the rest is advice. */
export function checkConnection(
  kind: CableKind,
  a: ConnectionEnd,
  bs: readonly ConnectionEnd[],
): ConnectionIssue[] {
  const ends = [a, ...bs];
  const issues: ConnectionIssue[] = [];
  if (new Set(ends.map((e) => e.port.id)).size !== ends.length) {
    issues.push({ code: 'same_port', severity: 'error', portId: a.port.id });
  }
  if (bs.length > 1 && kind !== 'dac-breakout') {
    issues.push({ code: 'too_many_ends', severity: 'error', portId: null });
  }
  for (const end of ends) {
    const portId = end.port.id;
    if (end.inUse) issues.push({ code: 'port_in_use', severity: 'error', portId });
    const fit = fits(kind, end);
    if (fit === 'no') issues.push({ code: 'plug_does_not_fit', severity: 'error', portId });
    if (fit === 'unusual') issues.push({ code: 'unusual_combination', severity: 'warning', portId });
  }
  if (issues.some((i) => i.severity === 'error')) return issues;

  issues.push(...checkCages(kind, a, bs), ...ends.flatMap((e) => checkTransceiver(kind, e)));
  const b = bs[0];
  if (isPower(kind) && b) {
    const directions = new Set([a.port.function, b.port.function]);
    if (!directions.has('power_in') || !directions.has('power_out')) {
      issues.push({ code: 'power_direction', severity: 'error', portId: b.port.id });
    }
  }
  if (isFiber(kind) && b && !transceiversMatch(a.transceiver, b.transceiver)) {
    issues.push({ code: 'transceiver_mismatch', severity: 'error', portId: b.port.id });
  }
  return issues;
}

/** A port as the connection check wants it. The cable that is being changed does not count as in use. */
export function connectionEnd(net: NetworkIndex, portId: string, ownCableId?: string): ConnectionEnd | null {
  const port = net.ports.get(portId);
  if (!port) return null;
  const cableId = net.endByPort.get(portId)?.cableId;
  return {
    port,
    transceiver: net.transceivers.get(portId) ?? null,
    inUse: cableId !== undefined && cableId !== ownCableId,
  };
}

const PREFERRED: readonly CableKind[] = ['cat6', 'dac', 'fiber-om4', 'fiber-os2', 'cat6a'];

/** Kinds of cable that can connect these ports, the most likely one first. */
export function possibleCableKinds(a: ConnectionEnd, bs: readonly ConnectionEnd[]): CableKind[] {
  const rank = (kind: CableKind) => {
    const issues = checkConnection(kind, a, bs);
    if (issues.some((i) => i.severity === 'error')) return null;
    const place = PREFERRED.indexOf(kind);
    return issues.length * 100 + (place < 0 ? PREFERRED.length : place);
  };
  return CABLE_KINDS.map((kind) => [kind, rank(kind)] as const)
    .filter((entry): entry is [CableKind, number] => entry[1] !== null)
    .toSorted((x, y) => x[1] - y[1])
    .map(([kind]) => kind);
}

/** The kind to choose when nobody did. Null when only something out of the ordinary would fit. */
export const likelyCableKind = (a: ConnectionEnd, bs: readonly ConnectionEnd[]): CableKind | null =>
  possibleCableKinds(a, bs).find((kind) => kind !== 'other') ?? null;

/** Checks that only make sense over the whole path, such as transceivers on both sides of a fibre panel. */
export function checkPath(net: NetworkIndex, path: TracePath): ConnectionIssue[] {
  const kinds = new Set(
    path.hops.flatMap((h) => {
      const kind = h.type === 'cable' ? net.cables.get(h.cableId)?.kind : undefined;
      return kind && isFiber(kind) ? [kind] : [];
    }),
  );
  if (kinds.size === 0) return [];
  const issues: ConnectionIssue[] = [];
  const singleMode = kinds.has('fiber-os2');
  if (singleMode && kinds.size > 1) issues.push({ code: 'fiber_mix', severity: 'error', portId: null });
  const [a, b] = path.ends.map((e) => (e.portId ? (net.transceivers.get(e.portId) ?? null) : null));
  if (!transceiversMatch(a ?? null, b ?? null)) {
    issues.push({ code: 'transceiver_mismatch', severity: 'error', portId: path.ends[1].portId });
  }
  return issues;
}
