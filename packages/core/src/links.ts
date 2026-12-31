import type { Cable, CableKind } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';

export interface RackLink {
  /** Sorted, so the direction of a cable does not matter. */
  rackIds: [string, string];
  cables: Cable[];
  kinds: Map<CableKind, number>;
}

/** Racks that are directly connected, with the cables that run between them. */
export function rackLinks(net: NetworkIndex): RackLink[] {
  const links = new Map<string, RackLink>();
  for (const cable of net.cables.values()) {
    const racks = new Set(
      (net.endsByCable.get(cable.id) ?? []).flatMap((end) => {
        const deviceId = end.portId ? net.ports.get(end.portId)?.deviceId : null;
        return (deviceId && net.devices.get(deviceId)?.rackId) || [];
      }),
    );
    const ids = [...racks].toSorted();
    // A breakout cable can reach several racks; every pair counts.
    for (const [i, a] of ids.entries()) {
      for (const b of ids.slice(i + 1)) {
        const key = `${a}|${b}`;
        const link: RackLink = links.get(key) ?? { rackIds: [a, b], cables: [], kinds: new Map() };
        link.cables.push(cable);
        link.kinds.set(cable.kind, (link.kinds.get(cable.kind) ?? 0) + 1);
        links.set(key, link);
      }
    }
  }
  return [...links.values()];
}
