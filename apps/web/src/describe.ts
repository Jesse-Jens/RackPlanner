import type { NetworkIndex, PlacementIssue, TracePath } from '@rackplanner/core';
import { displayU } from '@rackplanner/core';
import type { Dossier, Port, Rack } from '@rackplanner/schema';
import { type Language, NAMES, nameOf, type Translate } from './i18n.ts';

/** Readable names for things in the network, shared by the 2D, 3D and table views. */

export function ownerName(net: NetworkIndex, port: Port): string {
  return net.devices.get(port.deviceId ?? '')?.name ?? net.endpoints.get(port.endpointId ?? '')?.name ?? '?';
}

export function portLabel(net: NetworkIndex, portId: string | null): string {
  const port = portId ? net.ports.get(portId) : undefined;
  if (!port) return '?';
  const owner = ownerName(net, port);
  return port.endpointId ? owner : `${owner} · ${port.name}`;
}

export function roomName(dossier: Dossier, roomId: string | null): string | null {
  return dossier.rooms.find((r) => r.id === roomId)?.name ?? null;
}

/** "PP1 · Port 03" or, for something outside the racks, "WCD-005 · Kantoor". */
export function placeOf(net: NetworkIndex, dossier: Dossier, portId: string | null): string {
  const port = portId ? net.ports.get(portId) : undefined;
  const endpoint = port?.endpointId ? net.endpoints.get(port.endpointId) : undefined;
  const room = endpoint && roomName(dossier, endpoint.roomId);
  return room ? `${endpoint.name} · ${room}` : portLabel(net, portId);
}

export function configText(
  net: NetworkIndex,
  dossier: Dossier,
  portId: string,
  t: Translate,
  language: Language,
) {
  const config = net.configs.get(portId);
  if (!config) return null;
  if (config.adminState === 'off') return t('portOff');
  const parts: string[] = [];
  if (config.adminState === 'unknown') parts.push(t('portUnknown'));
  parts.push(nameOf(NAMES.portMode, config.mode, language));
  const native = dossier.vlans.find((v) => v.id === config.nativeVlanId);
  if (native) parts.push(`${t('vlan')} ${native.vid} ${native.name}`);
  if (config.mode === 'trunk') {
    if (config.allowedVlanMode === 'all') parts.push(t('allVlans'));
    if (config.allowedVlanMode === 'list') parts.push(t('vlanCount', { n: config.allowedVlanIds.length }));
  }
  if (config.speedMbps) {
    parts.push(config.speedMbps >= 1000 ? `${config.speedMbps / 1000}G` : `${config.speedMbps}M`);
  }
  if (config.poe === 'on') parts.push(t('poe'));
  return parts.join(', ');
}

export function issueText(issue: PlacementIssue, net: NetworkIndex, rack: Rack, t: Translate): string {
  const name = (id: string | null) => net.devices.get(id ?? '')?.name ?? '?';
  switch (issue.code) {
    case 'u_occupied':
      return t('issue_u_occupied', { u: displayU(rack, issue.u), other: name(issue.otherId) });
    case 'shelf_overlap':
      return t('issue_shelf_overlap', { other: name(issue.otherId) });
    case 'depth_conflict':
      return t('issue_depth_conflict', {
        other: name(issue.otherId),
        needed: issue.neededMm,
        available: issue.availableMm,
      });
    case 'hits_door':
      return t('issue_hits_door', { depth: issue.depthMm, available: issue.availableMm });
    case 'deeper_than_rails':
      return t('issue_deeper_than_rails', { depth: issue.depthMm, available: issue.availableMm });
    case 'depth_unknown': {
      const unknown = [issue.deviceId, issue.otherId].filter(
        (id) => id && net.devices.get(id)?.model.depthMm === null,
      );
      const names = unknown.map(name).join(', ');
      return t('issue_depth_unknown', { names: names || t('model').toLowerCase() });
    }
    default:
      return t(`issue_${issue.code}`);
  }
}

/** Ports at the outer ends of a path that are inside a rack, so they can be shown enlarged. */
export function visibleEnds(net: NetworkIndex, path: TracePath): string[] {
  const inRack = path.hops.flatMap((h) =>
    h.type === 'port' && net.ports.get(h.portId)?.deviceId ? [h.portId] : [],
  );
  const [first, last] = [inRack[0], inRack.at(-1)];
  return first === undefined ? [] : last === undefined || last === first ? [first] : [first, last];
}
