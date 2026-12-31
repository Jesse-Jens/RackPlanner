import {
  type ChangeProblem,
  type ConnectionIssue,
  colorName,
  type Difference,
  displayU,
  type NetworkIndex,
  type PlacementIssue,
  type TracePath,
} from '@rackplanner/core';
import type { DeviceModelDefinition, Dossier, Port, PortType, Rack } from '@rackplanner/schema';
import {
  auditObjectName,
  fieldName,
  formatLength,
  type Language,
  NAMES,
  nameOf,
  type Translate,
} from './i18n.ts';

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

/** "Magazijn, MG-01: PP1 · Port 03" or, for something outside the racks, "WCD-005 · Kantoor". */
export function placeOf(net: NetworkIndex, dossier: Dossier, portId: string | null): string {
  const port = portId ? net.ports.get(portId) : undefined;
  const rack = net.racks.get(net.devices.get(port?.deviceId ?? '')?.rackId ?? '');
  if (rack && dossier.racks.length > 1) {
    const row = dossier.rackRows.find((r) => r.id === rack.rowId);
    const place = [roomName(dossier, row?.roomId ?? null), rack.name].filter(Boolean).join(', ');
    return `${place}: ${portLabel(net, portId)}`;
  }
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

export function issueText(
  issue: PlacementIssue,
  net: NetworkIndex,
  rack: Pick<Rack, 'heightU' | 'numbering'>,
  t: Translate,
): string {
  const name = (id: string | null) => net.devices.get(id ?? '')?.name ?? '?';
  switch (issue.code) {
    case 'u_occupied':
      return t('issue_u_occupied', { u: displayU(rack, issue.u), other: name(issue.otherId) });
    case 'shelf_overlap':
    case 'side_occupied':
      return t(`issue_${issue.code}`, { other: name(issue.otherId) });
    case 'depth_conflict':
      return t('issue_depth_conflict', {
        other: name(issue.otherId),
        needed: issue.neededMm,
        available: issue.availableMm,
      });
    case 'hits_door':
      return t('issue_hits_door', { depth: issue.depthMm, available: issue.availableMm });
    case 'deeper_than_rails':
    case 'deeper_than_door_space':
      return t(`issue_${issue.code}`, { depth: issue.depthMm, available: issue.availableMm });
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

/** "24x RJ45, 4x SFP+" */
export function portCounts(counts: Partial<Record<PortType, number>>, language: Language): string {
  return Object.entries(counts)
    .map(([type, n]) => `${n}x ${nameOf(NAMES.portType, type as PortType, language)}`)
    .join(', ');
}

/** Height as people say it: "1U", or millimetres for what does not count in rack units. */
export const heightText = (m: Pick<DeviceModelDefinition, 'uHeight' | 'heightMm'>) =>
  m.uHeight > 0 ? `${m.uHeight}U` : `${m.heightMm} mm`;

export const depthText = (depthMm: number | null, t: Translate) =>
  depthMm === null ? t('depthUnknown') : `${depthMm} mm`;

/** Ports at the outer ends of a path that are inside a rack, so they can be shown enlarged. */
export function visibleEnds(net: NetworkIndex, path: TracePath): string[] {
  const inRack = path.hops.flatMap((h) =>
    h.type === 'port' && net.ports.get(h.portId)?.deviceId ? [h.portId] : [],
  );
  const [first, last] = [inRack[0], inRack.at(-1)];
  return first === undefined ? [] : last === undefined || last === first ? [first] : [first, last];
}

export function connectionText(issue: ConnectionIssue, net: NetworkIndex, t: Translate): string {
  return t(`connection_${issue.code}`, { port: portLabel(net, issue.portId) });
}

/** Why a change was refused, in one sentence. */
export function problemText(problem: ChangeProblem, net: NetworkIndex, t: Translate): string {
  switch (problem.code) {
    case 'placement': {
      const rack = net.racks.get(net.devices.get(problem.issue.deviceId)?.rackId ?? '');
      const numbering = rack ?? { heightU: 52, numbering: 'bottom_up' as const };
      return `${problem.name}: ${issueText(problem.issue, net, numbering, t)}`;
    }
    case 'connection':
      return connectionText(problem.issue, net, t);
    case 'rack_name_taken':
      return t('rackNameTaken', { name: problem.name });
    case 'vlan_taken':
      return t('vlanTaken', { vid: problem.vid });
    default:
      return t('requestFailed');
  }
}

/** Value of a field as a person would write it. */
export function plainValue(field: string, value: unknown, language: Language): string {
  if (value === null || value === undefined || value === '') return '–';
  if (typeof value === 'boolean') return language === 'nl' ? (value ? 'ja' : 'nee') : value ? 'yes' : 'no';
  if (field === 'color') return colorName(String(value), language);
  if (field === 'lengthMm') return formatLength(Number(value), language);
  if (field === 'model') {
    const { vendor, model } = value as { vendor: string; model: string };
    return `${vendor} ${model}`.trim();
  }
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object')) return value.join(', ') || '–';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** The same, with the names of what an id refers to. */
export function valueText(field: string, value: unknown, dossier: Dossier, language: Language): string {
  if (value !== null && value !== undefined && (field.endsWith('Id') || field.endsWith('Ids'))) {
    const lists = [
      dossier.sites,
      dossier.rooms,
      dossier.rackRows,
      dossier.racks,
      dossier.devices,
      dossier.vlans,
    ];
    const names = [value].flat().map((id) => {
      for (const list of lists) {
        const found = list.find((x) => x.id === id);
        if (found) return found.name;
      }
      return '?';
    });
    return names.join(', ') || '–';
  }
  return plainValue(field, value, language);
}

/** Lines such as "SW1: naam SW1 → Core". Ports and cable ends are left to the things they belong to. */
export function differenceTexts(
  differences: readonly Difference[],
  before: Dossier,
  after: Dossier,
  t: Translate,
  language: Language,
): string[] {
  return differences.flatMap(({ type, before: a, after: b, fields }) => {
    if ((type === 'ports' && (!a || !b)) || type === 'cableEnds' || type === 'transceivers') return [];
    const row = (b ?? a) as { name?: string; label?: string; portId?: string };
    const port = row.portId && [...after.ports, ...before.ports].find((p) => p.id === row.portId);
    const name = row.name ?? row.label ?? (port ? port.name : '');
    const kind = auditObjectName(type, language);
    if (!a) return [`${kind} ${name}: ${t('added')}`];
    if (!b) return [`${kind} ${name}: ${t('gone')}`];
    const parts = fields.map(
      ({ field, before: x, after: y }) =>
        `${fieldName(field, language)} ${valueText(field, x, before, language)} → ${valueText(field, y, after, language)}`,
    );
    return [`${kind} ${(a as { name?: string }).name ?? name}: ${parts.join('; ')}`];
  });
}
