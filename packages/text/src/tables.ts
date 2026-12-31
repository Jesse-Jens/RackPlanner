import {
  type CustomerView,
  colorName,
  displayU,
  hasSettings,
  listMaterials,
  type Material,
  type NetworkIndex,
  type PatchStep,
  type PortSettings,
  racksInOrder,
  settingsOf,
  type Wire,
  wiresOf,
} from '@rackplanner/core';
import type { Device, Dossier } from '@rackplanner/schema';
import { collator, configText, ownerName, portLabel, roomName, speedText, vlanText } from './describe.ts';
import { formatLength, type Language, NAMES, nameOf, type Translate } from './names.ts';

/** The contents of a drawing as tables, for CSV files and PDFs. */

export type Cell = string | number | null;
export interface Table {
  columns: string[];
  rows: Cell[][];
}
/** What the tables are made from and for whom. */
export interface TableSource {
  net: NetworkIndex;
  dossier: Dossier;
  t: Translate;
  language: Language;
  shows: CustomerView['shows'];
}

/** The VLANs on a port: "20 Kantoor", or for a trunk "10, 20, 30 (native 10)". */
export function vlansText(dossier: Dossier, settings: PortSettings, t: Translate): string {
  const native = dossier.vlans.find((v) => v.id === settings.nativeVlanId);
  if (settings.mode !== 'trunk') return native ? vlanText(native) : '';
  const allowed =
    settings.allowedVlanMode === 'all'
      ? t('allVlans')
      : settings.allowedVlanMode === 'unknown'
        ? '?'
        : dossier.vlans
            .filter((v) => settings.allowedVlanIds.includes(v.id))
            .map((v) => v.vid)
            .toSorted((a, b) => a - b)
            .join(', ') || '–';
  return `${allowed} (${t('nativeShort', { vid: native?.vid ?? '?' })})`;
}

/** What is at the other side of a port, without the panels in between. */
export function farText(net: NetworkIndex, wire: Wire | undefined): string {
  if (!wire || wire.idle) return '';
  if (wire.endpoints.length > 0) return wire.endpoints.map((e) => e.name).join(', ');
  return wire.far
    .flatMap((end) => {
      const port = net.ports.get(end.portId ?? '');
      return port && port.id !== wire.port.id
        ? [port.deviceId ? portLabel(net, port.id) : ownerName(net, port)]
        : [];
    })
    .join(', ');
}

export function materialText(m: Material, t: Translate, language: Language): string {
  switch (m.group) {
    case 'racks':
      return `${m.heightU}U, ${m.widthMm} × ${m.outerDepthMm} mm`;
    case 'transceivers':
      return [
        nameOf(NAMES.transceiver, m.kind, language),
        m.connector.toUpperCase(),
        m.speedMbps && speedText(m.speedMbps),
      ]
        .filter(Boolean)
        .join(', ');
    case 'cables':
    case 'fixed':
      return [
        nameOf(NAMES.cableKind, m.kind, language),
        m.lengthMm === null ? t('lengthUnknown') : formatLength(m.lengthMm, language),
        colorName(m.color, language),
      ].join(', ');
    default:
      return `${m.vendor} ${m.model}`.trim();
  }
}

/** "SR-01, U36: PP2 · Port 08", so a mechanic knows which cabinet to open. */
export function spotText({ net, dossier, t }: TableSource, portId: string | null): string {
  const port = net.ports.get(portId ?? '');
  if (!port) return t('unknown');
  const device = net.devices.get(port.deviceId ?? '');
  const rack = net.racks.get(device?.rackId ?? '');
  if (!device || !rack) {
    const room = roomName(dossier, net.endpoints.get(port.endpointId ?? '')?.roomId ?? null);
    return [portLabel(net, port.id), room].filter(Boolean).join(', ');
  }
  const u = device.positionU === null ? '' : `, U${displayU(rack, device.positionU)}`;
  return `${rack.name}${u}: ${portLabel(net, port.id)}`;
}

export interface StepText {
  from: string;
  to: string;
  kind: string;
  color: string;
  length: string;
  endpoint: string;
  config: string;
}

export function stepText(source: TableSource, step: PatchStep): StepText {
  const { net, dossier, t, language, shows } = source;
  const [from = null, ...to] = step.portIds;
  const { kind, color, lengthMm } = step.cable;
  return {
    from: spotText(source, from),
    to: to.map((id) => spotText(source, id)).join('; ') || t('unknown'),
    kind: nameOf(NAMES.cableKind, kind, language),
    color: colorName(color, language),
    length: lengthMm === null ? t('unknown') : formatLength(lengthMm, language),
    endpoint: step.endpoints.map((e) => e.name).join(', '),
    config: step.configured
      .map((port) => {
        const text = configText(net, dossier, port.id, t, language, shows);
        return step.configured.length > 1 ? `${portLabel(net, port.id)}: ${text}` : text;
      })
      .join('; '),
  };
}

const inRacks = ({ net, dossier }: TableSource): Device[] => {
  const racks = racksInOrder(dossier);
  return [...net.devices.values()].toSorted(
    (a, b) =>
      (racks.get(a.rackId) ?? 0) - (racks.get(b.rackId) ?? 0) ||
      (b.positionU ?? 0) - (a.positionU ?? 0) ||
      collator.compare(a.name, b.name),
  );
};

function devices(source: TableSource): Table {
  const { net, t, language } = source;
  return {
    columns: [
      t('rack'),
      t('rackUnit'),
      t('mount'),
      t('name'),
      t('category'),
      t('vendor'),
      t('modelName'),
      t('partNumber'),
      t('managementIp'),
      t('mac'),
      t('serial'),
      t('externalId'),
      t('notes'),
    ],
    rows: inRacks(source).map((d) => {
      const rack = net.racks.get(d.rackId);
      return [
        rack?.name ?? '?',
        rack && d.positionU !== null ? displayU(rack, d.positionU) : null,
        nameOf(NAMES.mount, d.mount, language),
        d.name,
        nameOf(NAMES.category, d.model.category, language),
        d.model.vendor,
        d.model.model,
        d.model.partNumber ?? null,
        d.managementIp,
        d.mac,
        d.serial,
        d.externalId,
        d.notes,
      ];
    }),
  };
}

function cables(source: TableSource): Table {
  const { net, dossier, t, language } = source;
  const rows = dossier.cables.map((cable): Cell[] => {
    const ends = (net.endsByCable.get(cable.id) ?? []).toSorted(
      (a, b) => a.side.localeCompare(b.side) || a.lane - b.lane,
    );
    const [from, ...to] = ends;
    return [
      cable.label,
      spotText(source, from?.portId ?? null),
      to.map((e) => spotText(source, e.portId)).join('; '),
      nameOf(NAMES.cableKind, cable.kind, language),
      colorName(cable.color, language),
      cable.lengthMm === null ? null : cable.lengthMm / 1000,
      nameOf(NAMES.lengthSource, cable.lengthSource, language),
      nameOf(NAMES.cableStatus, cable.status, language),
      cable.note,
    ];
  });
  return {
    columns: [
      t('label'),
      t('from'),
      t('to'),
      t('kind'),
      t('color'),
      t('lengthInMeters'),
      t('lengthSource'),
      t('status'),
      t('note'),
    ],
    rows: rows.toSorted((a, b) => collator.compare(String(a[0]), String(b[0]))),
  };
}

function ports(source: TableSource): Table {
  const { net, dossier, t, language } = source;
  const state = (value: 'on' | 'off' | 'unknown') => nameOf(NAMES.triState, value, language);
  const wires = new Map(wiresOf(net).map((w) => [w.port.id, w]));
  const vlan = (id: string | null) => dossier.vlans.find((v) => v.id === id)?.vid ?? null;
  return {
    columns: [
      t('rack'),
      t('device'),
      t('port'),
      t('portType'),
      t('adminState'),
      t('mode'),
      t('nativeVlan'),
      t('allowedVlans'),
      t('speedInMbps'),
      t('poe'),
      t('lagGroup'),
      t('dot1x'),
      t('description'),
      t('cable'),
      t('connectedTo'),
    ],
    rows: inRacks(source).flatMap((device) =>
      (net.portsByOwner.get(device.id) ?? []).map((port): Cell[] => {
        const settings = settingsOf(net, port.id);
        const placed = wires.get(port.id)?.placed;
        const cableId = net.endByPort.get(port.id)?.cableId;
        const other = (net.endsByCable.get(cableId ?? '') ?? []).filter((e) => e.portId !== port.id);
        return [
          net.racks.get(device.rackId)?.name ?? '?',
          device.name,
          port.name,
          nameOf(NAMES.portType, port.portType, language),
          ...(hasSettings(port)
            ? [
                state(settings.adminState),
                nameOf(NAMES.portMode, settings.mode, language),
                vlan(settings.nativeVlanId),
                settings.mode === 'trunk'
                  ? settings.allowedVlanMode === 'list'
                    ? settings.allowedVlanIds
                        .flatMap((id) => vlan(id) ?? [])
                        .toSorted((a, b) => a - b)
                        .join(' ')
                    : nameOf(NAMES.allowedVlans, settings.allowedVlanMode, language)
                  : null,
                settings.speedMbps,
                placed?.poeWatts ? state(settings.poe) : null,
                settings.lagGroup,
                settings.mode === 'access' ? state(settings.dot1x) : null,
                settings.description,
              ]
            : Array<Cell>(9).fill(null)),
          net.cables.get(cableId ?? '')?.label ?? null,
          farText(net, wires.get(port.id)) || other.map((e) => spotText(source, e.portId)).join('; '),
        ];
      }),
    ),
  };
}

function endpoints(source: TableSource): Table {
  const { net, dossier, t, language } = source;
  const served = new Map<string, string[]>();
  for (const wire of wiresOf(net)) {
    if (!wire.forwards) continue;
    for (const { id } of wire.endpoints)
      served.set(id, [...(served.get(id) ?? []), portLabel(net, wire.port.id)]);
  }
  return {
    columns: [t('name'), t('kind'), t('room'), t('ip'), t('mac'), t('poeInWatts'), t('connectedTo')],
    rows: dossier.endpoints
      .toSorted((a, b) => collator.compare(a.name, b.name))
      .map((e) => [
        e.name,
        nameOf(NAMES.endpointKind, e.kind, language),
        roomName(dossier, e.roomId),
        e.ip,
        e.mac,
        e.poeWatts,
        (served.get(e.id) ?? []).join('; '),
      ]),
  };
}

/** With the current drawing next to it, it also says what a design needs and leaves over. */
export function materialTable(source: TableSource, current: Dossier | null): Table {
  const { dossier, t, language } = source;
  return {
    columns: [
      t('kind'),
      t('description'),
      t('partNumber'),
      ...(current ? [t('extraNeeded'), t('leftOver'), t('totalInDesign')] : [t('totalCount')]),
    ],
    rows: listMaterials(dossier, current).map(({ material: m, total, needed, freed }) => [
      nameOf(NAMES.material, m.group, language),
      materialText(m, t, language),
      'partNumber' in m ? m.partNumber : null,
      ...(current ? [needed, freed, total] : [total]),
    ]),
  };
}

export function vlanTable({ net, dossier, t, language, shows }: TableSource): Table {
  const configs = [...net.configs.values()].filter((c) => c.adminState !== 'off');
  return {
    columns: [
      t('vlan'),
      t('name'),
      t('purpose'),
      ...(shows.showIp ? [t('subnet')] : []),
      t('untaggedPorts'),
      t('taggedPorts'),
    ],
    rows: dossier.vlans
      .toSorted((a, b) => a.vid - b.vid)
      .map((vlan) => [
        vlan.vid,
        vlan.name,
        nameOf(NAMES.vlanPurpose, vlan.purpose, language),
        ...(shows.showIp ? [vlan.subnet] : []),
        configs.filter((c) => c.nativeVlanId === vlan.id && c.mode !== 'trunk').length,
        configs.filter(
          (c) =>
            c.mode === 'trunk' &&
            (c.nativeVlanId === vlan.id ||
              c.allowedVlanMode === 'all' ||
              (c.allowedVlanMode === 'list' && c.allowedVlanIds.includes(vlan.id))),
        ).length,
      ]),
  };
}

/** Files somebody can open in a spreadsheet. The list of materials needs the current drawing as well. */
export const TABLE_NAMES = ['devices', 'cables', 'ports', 'endpoints', 'materials'] as const;
export type TableName = (typeof TABLE_NAMES)[number];

export function tableOf(name: TableName, source: TableSource, current: Dossier | null): Table {
  if (name === 'materials') return materialTable(source, current);
  return { devices, cables, ports, endpoints }[name](source);
}

/** Everything a member of staff sees. */
export const ALL_SHOWN: CustomerView['shows'] = {
  showIp: true,
  showMac: true,
  showSerial: true,
  showPhotos: true,
  showVlans: true,
  showPortConfig: true,
  showEndpoints: true,
  allowPdf: true,
};
