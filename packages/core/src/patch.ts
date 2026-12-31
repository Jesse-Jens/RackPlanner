import type { Cable, Device, Dossier, Endpoint, Port } from '@rackplanner/schema';
import { cachedLayout } from './layout.ts';
import type { NetworkIndex } from './network.ts';
import { hasSettings } from './port-settings.ts';
import { trace } from './trace.ts';

/** The patch instruction: every cable once, in the order in which somebody works through the racks. */

export interface PatchStep {
  /** From 1, through all groups. */
  number: number;
  cable: Cable;
  /** Null: that end has not been recorded. The first end is on the device of the group. */
  portIds: (string | null)[];
  /** What the cable serves in the end, without the wall outlets on the way. */
  endpoints: Endpoint[];
  /** The ports of switches and gateways on this path, whose settings have to match. */
  configured: Port[];
}

export interface PatchGroup {
  /** Null: cables that do not come into any rack. */
  device: Device | null;
  steps: PatchStep[];
}

const PANELS = new Set(['patch_panel', 'fiber_panel']);
/** Cabling of the building ends at the back of a panel or an outlet. */
export const isRearPort = (port: Pick<Port, 'modelKey'> | undefined) =>
  port?.modelKey.endsWith(':back') === true;

export function patchInstruction(net: NetworkIndex, dossier: Dossier): PatchGroup[] {
  const racks = racksInOrder(dossier);
  const order = (device: Device) => [
    racks.get(device.rackId) ?? 0,
    // Panels first: that is where patching starts.
    PANELS.has(device.model.category) ? 0 : 1,
    -(device.positionU ?? 0),
    device.xMm ?? 0,
  ];
  const devices = [...net.devices.values()].toSorted((a, b) => {
    const [x, y] = [order(a), order(b)];
    const at = x.findIndex((value, i) => value !== y[i]);
    return at < 0 ? 0 : (x[at] as number) - (y[at] as number);
  });

  const done = new Set<string>();
  let number = 0;
  const step = (cable: Cable, first: string | null): PatchStep => {
    done.add(cable.id);
    const ends = (net.endsByCable.get(cable.id) ?? []).toSorted(
      (a, b) =>
        Number(b.portId === first) - Number(a.portId === first) ||
        a.side.localeCompare(b.side) ||
        a.lane - b.lane,
    );
    const reached = trace(net, { kind: 'cable', id: cable.id }).flatMap((path) =>
      path.hops.flatMap((hop) => (hop.type === 'port' ? (net.ports.get(hop.portId) ?? []) : [])),
    );
    const endpoints = new Set(reached.map((port) => net.endpoints.get(port.endpointId ?? '')));
    return {
      number: ++number,
      cable,
      portIds: ends.map((e) => e.portId),
      endpoints: [...endpoints].flatMap((e) => (e && e.kind !== 'wall_outlet' ? [e] : [])),
      configured: [...new Set(reached)].filter((port) => hasSettings(port) && net.configs.has(port.id)),
    };
  };

  const groups: PatchGroup[] = [];
  for (const device of devices) {
    const place = new Map(cachedLayout(device.model).ports.map((p, i) => [p.key, i]));
    const ports = (net.portsByOwner.get(device.id) ?? []).toSorted(
      (a, b) =>
        Number(isRearPort(a)) - Number(isRearPort(b)) ||
        (place.get(a.modelKey) ?? 0) - (place.get(b.modelKey) ?? 0),
    );
    const steps = ports.flatMap((port) => {
      const cable = net.cables.get(net.endByPort.get(port.id)?.cableId ?? '');
      return cable && !done.has(cable.id) ? [step(cable, port.id)] : [];
    });
    if (steps.length > 0) groups.push({ device, steps });
  }
  const outside = dossier.cables.filter((c) => !done.has(c.id)).map((c) => step(c, null));
  if (outside.length > 0) groups.push({ device: null, steps: outside });
  return groups;
}

/** Site by site, row by row, in the order in which the racks stand. */
export function racksInOrder(dossier: Dossier): Map<string, number> {
  const siteAt = new Map(dossier.sites.map((s, i) => [s.id, i]));
  const rows = new Map(dossier.rackRows.map((r) => [r.id, r]));
  const roomAt = new Map(dossier.rooms.map((r, i) => [r.id, i]));
  const key = (rowId: string) => {
    const row = rows.get(rowId);
    return [siteAt.get(row?.siteId ?? '') ?? 0, roomAt.get(row?.roomId ?? '') ?? 0, row?.sortOrder ?? 0];
  };
  const sorted = dossier.racks.toSorted((a, b) => {
    const [x, y] = [
      [...key(a.rowId), a.positionInRow],
      [...key(b.rowId), b.positionInRow],
    ];
    const at = x.findIndex((value, i) => value !== y[i]);
    return at < 0 ? 0 : (x[at] as number) - (y[at] as number);
  });
  return new Map(sorted.map((rack, i) => [rack.id, i]));
}

/** Steps that still have to be done. A ticked step is a cable that has been connected. */
export const isDone = ({ cable }: PatchStep) => cable.status === 'connected' || cable.status === 'tested';
