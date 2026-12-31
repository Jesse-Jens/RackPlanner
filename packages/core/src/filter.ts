import type { CableKind, CableStatus, TriState } from '@rackplanner/schema';
import type { Finding } from './checks.ts';
import type { NetworkIndex } from './network.ts';
import { type OutageCause, outageOf } from './outage.ts';
import { carriesVlan, type Wire, wiresOf } from './port-settings.ts';

/** What to show; everything else is dimmed. Null means that it does not matter. */
export interface NetworkFilter {
  vlanId: string | null;
  cableKind: CableKind | null;
  status: CableStatus | null;
  poe: TriState | null;
  deviceId: string | null;
  /** Only what the checks have something to say about. */
  problems: boolean;
  /** Only what stops working when this fails. */
  outage: OutageCause | null;
}

export const NO_FILTER: NetworkFilter = {
  vlanId: null,
  cableKind: null,
  status: null,
  poe: null,
  deviceId: null,
  problems: false,
  outage: null,
};

export const isFiltering = (filter: NetworkFilter) =>
  filter.problems || Object.values(filter).some((value) => value !== null && value !== false);

export interface Members {
  portIds: Set<string>;
  cableIds: Set<string>;
  deviceIds: Set<string>;
}

const inBoth = (a: ReadonlySet<string>, b: ReadonlySet<string>) => new Set([...a].filter((id) => b.has(id)));
const noMembers = (): Members => ({ portIds: new Set(), cableIds: new Set(), deviceIds: new Set() });

function addCable(net: NetworkIndex, members: Members, cableId: string): void {
  members.cableIds.add(cableId);
  for (const end of net.endsByCable.get(cableId) ?? []) if (end.portId) members.portIds.add(end.portId);
}

/** Ports that match, with everything their path runs through. */
function alongWires(net: NetworkIndex, wanted: (wire: Wire) => boolean): Members {
  const members = noMembers();
  for (const wire of wiresOf(net)) {
    if (!wanted(wire)) continue;
    for (const id of wire.portIds) members.portIds.add(id);
    for (const id of wire.cableIds) members.cableIds.add(id);
  }
  return members;
}

/** Every port that carries a VLAN, and the cables it runs over. */
export const vlanMembers = (net: NetworkIndex, vlanId: string): Members =>
  alongWires(net, ({ config }) => config !== undefined && carriesVlan(config, vlanId));

function problemMembers(net: NetworkIndex, findings: readonly Finding[]): Members {
  const members = noMembers();
  for (const { kind, id } of findings.flatMap((f) => f.places)) {
    if (kind === 'port') {
      members.portIds.add(id);
      const cableId = net.endByPort.get(id)?.cableId;
      if (cableId) members.cableIds.add(cableId);
    } else if (kind === 'cable') addCable(net, members, id);
    else if (kind === 'device') members.deviceIds.add(id);
    else if (kind === 'endpoint') {
      for (const port of net.portsByOwner.get(id) ?? []) {
        const cableId = net.endByPort.get(port.id)?.cableId;
        if (cableId) addCable(net, members, cableId);
      }
    }
  }
  return members;
}

/** Whatever loses its power or connection, with the cables it hangs on, and the cause itself. */
function outageMembers(net: NetworkIndex, cause: OutageCause): Members {
  const members = noMembers();
  if (cause.kind === 'device') members.deviceIds.add(cause.id);
  if (cause.kind === 'cable') addCable(net, members, cause.id);
  const losses = outageOf(net, cause);
  const lost = new Set(losses.map((l) => l.id));
  for (const { kind, id } of losses) if (kind === 'device') members.deviceIds.add(id);
  for (const wire of wiresOf(net)) {
    if (!wire.endpoints.some((e) => lost.has(e.id)) && !wire.outlets.some((e) => lost.has(e.id))) continue;
    for (const id of wire.portIds) members.portIds.add(id);
    for (const id of wire.cableIds) members.cableIds.add(id);
  }
  return members;
}

/** What meets every wish of the filter. Null when nothing is filtered. */
export function filterMembers(
  net: NetworkIndex,
  filter: NetworkFilter,
  findings: () => readonly Finding[],
): Members | null {
  const parts: Members[] = [];
  const { vlanId, cableKind, status, poe, deviceId, problems, outage } = filter;
  if (vlanId) parts.push(vlanMembers(net, vlanId));
  if (poe)
    parts.push(
      alongWires(net, ({ config, placed }) => (config?.poe ?? (placed.poeWatts ? 'unknown' : null)) === poe),
    );
  if (cableKind || status) {
    const members = noMembers();
    for (const cable of net.cables.values()) {
      if (cableKind && cable.kind !== cableKind) continue;
      if (status && cable.status !== status) continue;
      addCable(net, members, cable.id);
    }
    parts.push(members);
  }
  if (deviceId) {
    const members = noMembers();
    members.deviceIds.add(deviceId);
    for (const port of net.portsByOwner.get(deviceId) ?? []) {
      members.portIds.add(port.id);
      const cableId = net.endByPort.get(port.id)?.cableId;
      if (cableId) addCable(net, members, cableId);
    }
    parts.push(members);
  }
  if (problems) parts.push(problemMembers(net, findings()));
  if (outage) parts.push(outageMembers(net, outage));
  const [first, ...rest] = parts;
  if (!first) return null;
  return rest.reduce(
    (a, b) => ({
      portIds: inBoth(a.portIds, b.portIds),
      cableIds: inBoth(a.cableIds, b.cableIds),
      deviceIds: inBoth(a.deviceIds, b.deviceIds),
    }),
    first,
  );
}
