import type { Dossier, LabelFormat, LabelRequest, Port } from '@rackplanner/schema';
import { cachedLayout } from './layout.ts';
import type { NetworkIndex } from './network.ts';
import { isRearPort, patchInstruction, racksInOrder } from './patch.ts';
import { displayU } from './units.ts';

/** What can stand between braces in a pattern. */
export const LABEL_FIELDS = ['code', 'room', 'rack', 'u', 'device', 'port', 'nn'] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];
export const DEFAULT_PATTERN = '{rack} {device}:{port}';

/** Fields in a pattern that do not exist, so a typing error is not printed five hundred times. */
export function unknownFields(pattern: string): string[] {
  const known = new Set<string>(LABEL_FIELDS);
  return [...pattern.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1] ?? '').filter((name) => !known.has(name));
}

export function portText(net: NetworkIndex, dossier: Dossier, port: Port, format: LabelFormat): string {
  const device = net.devices.get(port.deviceId ?? '');
  const rack = net.racks.get(device?.rackId ?? '');
  if (!device || !rack) return net.endpoints.get(port.endpointId ?? '')?.name ?? port.name;
  const row = dossier.rackRows.find((r) => r.id === rack.rowId);
  const room = dossier.rooms.find((r) => r.id === row?.roomId);
  // A device on a shelf has the height of that shelf.
  const positionU = device.positionU ?? net.devices.get(device.shelfDeviceId ?? '')?.positionU ?? null;
  // The back of a panel port is known by the number on the front.
  const key = port.modelKey.replace(/:back$/, '');
  const printed = cachedLayout(device.model).ports.find((p) => p.key === key)?.label || port.name;
  const digits = /\d+(?=\D*$)/.exec(printed)?.[0];
  const values: Record<LabelField, string> = {
    code: room?.labelCode || '?',
    room: room?.name ?? '?',
    rack: rack.name,
    u: positionU === null ? '?' : String(displayU(rack, positionU)),
    device: device.name,
    port: printed,
    nn: digits ? digits.padStart(2, '0') : printed,
  };
  if (format.kind === 'tia606') {
    // Points, hyphens and colons separate the parts, so they cannot be in the name of the rack.
    const name = values.rack.replace(/[^\p{L}\p{N}]/gu, '');
    return `${values.code}.${name}-${values.u.padStart(2, '0')}:${values.nn}`;
  }
  return format.pattern.replace(/\{([^{}]*)\}/g, (all, name: string) => values[name as LabelField] ?? all);
}

export interface Label {
  /** The first line is the largest. */
  lines: string[];
  /** For a rack: the id in its QR code, which stays the same when a design is carried out. */
  rackId?: string;
}

/** In the order of the patch instruction, so the labels come off the sheet in the order of the work. */
export function labelsFor(
  net: NetworkIndex,
  dossier: Dossier,
  request: Pick<LabelRequest, 'subject' | 'format' | 'rackId' | 'onlyPlanned'>,
): Label[] {
  const { subject, format, rackId, onlyPlanned } = request;
  const text = (id: string | null) => {
    const port = net.ports.get(id ?? '');
    return port ? portText(net, dossier, port, format) : '?';
  };
  const rackOf = (id: string | null) =>
    net.devices.get(net.ports.get(id ?? '')?.deviceId ?? '')?.rackId ?? null;
  const wanted = racksInOrder(dossier);
  if (subject === 'racks') {
    return dossier.racks
      .filter((r) => !rackId || r.id === rackId)
      .toSorted((a, b) => (wanted.get(a.id) ?? 0) - (wanted.get(b.id) ?? 0))
      .map((rack) => {
        const row = dossier.rackRows.find((r) => r.id === rack.rowId);
        const room = dossier.rooms.find((r) => r.id === row?.roomId);
        return { lines: [rack.name, room?.name ?? ''].filter(Boolean), rackId: rack.originId ?? rack.id };
      });
  }
  const steps = patchInstruction(net, dossier)
    .flatMap((group) => group.steps)
    .filter(({ cable }) => !onlyPlanned || cable.status === 'planned');

  if (subject === 'cables') {
    return steps
      .filter(({ portIds }) => !rackId || portIds.some((id) => rackOf(id) === rackId))
      .flatMap(({ cable, portIds: [first = null, ...others] }) => {
        // One for each end: where it goes, and where the other side is.
        const near = [cable.label || '–', text(first), `→ ${others.map(text).join(', ')}`];
        const far = others.map((id) => [cable.label || '–', text(id), `→ ${text(first)}`]);
        return [near, ...far].map((lines) => ({ lines }));
      });
  }
  if (subject === 'ports') {
    const planned = new Set(steps.flatMap((s) => s.portIds));
    const served = new Map(
      steps.flatMap(({ portIds, endpoints }) =>
        portIds.map((id) => [id, endpoints.map((e) => e.name).join(', ')] as const),
      ),
    );
    return devicesInOrder(net, dossier, rackId).flatMap((device) =>
      (net.portsByOwner.get(device.id) ?? [])
        .filter((p) => p.function === 'passthrough' && !isRearPort(p))
        .filter((p) => !onlyPlanned || planned.has(p.id) || planned.has(p.pairedPortId))
        .map((p) => ({
          lines: [text(p.id), served.get(p.id) || served.get(p.pairedPortId) || ''].filter(Boolean),
        })),
    );
  }
  return devicesInOrder(net, dossier, rackId).map((device) => {
    const rack = net.racks.get(device.rackId);
    const u = rack && device.positionU !== null ? `, U${displayU(rack, device.positionU)}` : '';
    return { lines: [device.name, `${rack?.name ?? '?'}${u}`] };
  });
}

function devicesInOrder(net: NetworkIndex, dossier: Dossier, rackId: string | null) {
  const racks = racksInOrder(dossier);
  return [...net.devices.values()]
    .filter((d) => !rackId || d.rackId === rackId)
    .toSorted(
      (a, b) =>
        (racks.get(a.rackId) ?? 0) - (racks.get(b.rackId) ?? 0) || (b.positionU ?? 0) - (a.positionU ?? 0),
    );
}

/** Rooms with a rack that have no code yet; labels in the form of TIA-606 need one. */
export function roomsWithoutCode(dossier: Dossier): string[] {
  const used = new Set(dossier.racks.map((r) => dossier.rackRows.find((row) => row.id === r.rowId)?.roomId));
  return dossier.rooms.filter((r) => used.has(r.id) && !r.labelCode).map((r) => r.name);
}
