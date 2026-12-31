import type { CableKind, CableStatus, Device, Endpoint, EndpointKind, Port, Room } from '@rackplanner/schema';
import { zDevice } from '@rackplanner/schema';
import { normalizeMac } from './addresses.ts';
import { dataPorts } from './bulk.ts';
import { defaultColor } from './colors.ts';
import { type ConnectionEnd, checkConnection, likelyCableKind } from './connect.ts';
import type { Edit } from './edit.ts';
import { looksLikeSecret } from './secrets.ts';

/**
 * The table in which every line is one patch point: panel port, fixed cable, wall outlet, endpoint and
 * switch port. It is typed or pasted from a spreadsheet. The preview and saving use the same code.
 */
export const ENTRY_COLUMNS = [
  'panel',
  'port',
  'label',
  'room',
  'outlet',
  'endpoint',
  'kind',
  'mac',
  'ip',
  'switch',
  'switchPort',
] as const;
export type EntryColumn = (typeof ENTRY_COLUMNS)[number];
export type EntryRow = Record<EntryColumn, string>;
export const EMPTY_ENTRY = Object.fromEntries(ENTRY_COLUMNS.map((c) => [c, ''])) as EntryRow;

/** Splits what a spreadsheet puts on the clipboard. Cells with a line break or tab are in quotes. */
export function parseTable(text: string): string[][] {
  const separator = text.includes('\t') ? '\t' : text.includes(';') ? ';' : '\t';
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    rows.at(-1)?.push(cell.trim());
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (quoted) {
      if (char !== '"') cell += char === '\n' || char === '\r' ? ' ' : char;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) endCell();
    else if (char === '\n') {
      endCell();
      rows.push([]);
    } else if (char !== '\r') cell += char;
  }
  endCell();
  return rows.filter((row) => row.some((c) => c !== ''));
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const HEADERS: Record<EntryColumn, readonly string[]> = {
  panel: ['patchpaneel', 'paneel', 'patchpanel', 'panel', 'pp'],
  port: ['paneelpoort', 'poort', 'patchpoort', 'patchpunt', 'panelport', 'port', 'poortnummer', 'patchpoint'],
  label: ['kabellabel', 'label', 'kabel', 'kabelnummer', 'cablelabel', 'cable'],
  room: ['ruimte', 'kamer', 'lokaal', 'room', 'locatie', 'location'],
  outlet: ['wandcontactdoos', 'contactdoos', 'outlet', 'walloutlet', 'wcd', 'aansluitpunt', 'wallport'],
  endpoint: ['endpoint', 'apparaat', 'device', 'naam', 'name', 'hostname', 'eindpunt'],
  kind: ['soort', 'type', 'kind', 'soortapparaat', 'devicetype'],
  mac: ['mac', 'macadres', 'macaddress'],
  ip: ['ip', 'ipadres', 'ipaddress'],
  switch: ['switch', 'switchnaam', 'switchname'],
  switchPort: ['switchpoort', 'switchport', 'swpoort', 'swport'],
};

/** Which column each cell of the first line names, or null when that line is not a heading. */
export function matchHeader(cells: readonly string[]): (EntryColumn | null)[] | null {
  const found = cells.map(
    (cell) => ENTRY_COLUMNS.find((column) => HEADERS[column].includes(plain(cell))) ?? null,
  );
  const filled = cells.filter((c) => c !== '').length;
  const known = found.filter(Boolean).length;
  return known >= Math.min(2, filled) && known * 2 >= filled && known > 0 ? found : null;
}

const KINDS: Record<EndpointKind, readonly string[]> = {
  wall_outlet: ['wandcontactdoos', 'contactdoos', 'walloutlet', 'outlet', 'wcd'],
  workstation: ['werkplek', 'werkstation', 'workstation', 'pc', 'computer', 'laptop', 'desktop', 'dock'],
  phone: ['telefoon', 'phone', 'voip', 'toestel', 'ipphone'],
  access_point: ['accesspoint', 'ap', 'wifi', 'wap'],
  camera: ['camera', 'cam', 'ipcamera', 'cctv'],
  printer: ['printer', 'multifunctional', 'mfp', 'copier', 'kopieerapparaat'],
  server: ['server', 'nas'],
  guest: ['gast', 'gasten', 'gastaansluiting', 'guest', 'visitor', 'bezoeker'],
  iot: ['iot', 'iotapparaat', 'iotdevice', 'sensor', 'thermostaat', 'thermostat'],
  provider: ['provider', 'isp', 'internet'],
  mains: ['stroomgroep', 'mains', 'mainscircuit'],
  other: ['overig', 'other', 'anders'],
};
export function parseEndpointKind(text: string): EndpointKind | null {
  const wanted = plain(text);
  return (Object.keys(KINDS) as EndpointKind[]).find((kind) => KINDS[kind].includes(wanted)) ?? null;
}

export interface EntryIssue {
  code:
    | 'unknown_device'
    | 'ambiguous_device'
    | 'unknown_port'
    | 'port_in_use'
    | 'port_missing'
    | 'not_a_panel'
    | 'device_missing'
    | 'mac_invalid'
    | 'ip_invalid'
    | 'kind_unknown'
    | 'name_missing'
    | 'does_not_fit'
    | 'nothing_to_connect'
    | 'looks_like_secret';
  severity: 'error' | 'warning';
  column: EntryColumn;
}
export interface EntryResult {
  /**
   * A line with an error is left out completely; the others are not affected by it. A line with only a
   * port counts as empty.
   */
  status: 'empty' | 'ok' | 'error';
  issues: EntryIssue[];
  added: { room: number; endpoint: number; cable: number };
}
export interface EntryOptions {
  /** Names are looked up in this rack first. */
  rackId: string | null;
  /** Kind of the fixed cabling between panel and outlet. Null: the most likely one. */
  kind: CableKind | null;
  status: CableStatus;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function findDevice(edit: Edit, name: string, rackId: string | null): Device | 'unknown' | 'ambiguous' {
  const named = edit.all('devices').filter((d) => same(d.name, name));
  const here = named.filter((d) => d.rackId === rackId);
  const found = here.length > 0 ? here : named;
  return found.length > 1 ? 'ambiguous' : (found[0] ?? 'unknown');
}

/** Finds "Poort 03", "3" or "gi1/0/3". A bare number means the number that is printed on the device. */
function findPort(edit: Edit, device: Device, text: string): Port | null {
  const front = dataPorts(device, edit.portsOf(device.id)).filter(
    ({ port, placed }) => port.function !== 'passthrough' || placed.face === 'front',
  );
  const exact = front.find(({ port }) => same(port.name, text));
  if (exact) return exact.port;
  const number = /(\d+)\D*$/.exec(text)?.[1];
  if (!number) return null;
  return front.find(({ placed }) => placed.number === Number(number))?.port ?? null;
}

/** What a port of something that is still to be made will look like. */
const future = (portType: Port['portType']): ConnectionEnd => ({
  port: { id: `new-${portType}`, portType, function: 'passthrough' },
  transceiver: null,
});

/** Fills in the lines of the table. Everything in it can be undone as one step. */
export function enterPatchPoints(
  edit: Edit,
  rows: readonly EntryRow[],
  options: EntryOptions,
): EntryResult[] {
  let above = { panel: '', switch: '' };
  return rows.map((row): EntryResult => {
    const cells = Object.fromEntries(ENTRY_COLUMNS.map((c) => [c, row[c].trim()])) as EntryRow;
    const added = { room: 0, endpoint: 0, cable: 0 };
    if (ENTRY_COLUMNS.every((c) => cells[c] === '')) return { status: 'empty', issues: [], added };
    // As in many spreadsheets, a name that is left out is the one on the line above.
    if (cells.port && !cells.panel) cells.panel = above.panel;
    if (cells.switchPort && !cells.switch) cells.switch = above.switch;
    if (cells.endpoint && !cells.outlet && parseEndpointKind(cells.kind) === 'wall_outlet') {
      Object.assign(cells, { outlet: cells.endpoint, endpoint: '', kind: '' });
    }
    above = { panel: cells.panel || above.panel, switch: cells.switch || above.switch };
    const plan = checkRow(edit, cells, options);
    // A line that was only prepared with a port still waits for the other half; that is not a mistake.
    const waiting = plan.issues.every((i) => i.code === 'nothing_to_connect') && plan.issues.length > 0;
    if (waiting && !cells.outlet && !cells.endpoint && !cells.label && !cells.kind && !cells.room)
      return { status: 'empty', issues: [], added };
    if (plan.issues.some((i) => i.severity === 'error'))
      return { status: 'error', issues: plan.issues, added };
    return { status: 'ok', issues: plan.issues, added: carryOut(edit, cells, plan, options) };
  });
}

interface RowPlan {
  issues: EntryIssue[];
  /** Front port of the panel; its rear is the paired port. */
  panelPort: Port | null;
  switchPort: Port | null;
  siteId: string | null;
  kind: EndpointKind;
  mac: string | null;
  ip: string | null;
}

function checkRow(edit: Edit, cells: EntryRow, options: EntryOptions): RowPlan {
  const issues: EntryIssue[] = [];
  const report = (
    code: EntryIssue['code'],
    column: EntryColumn,
    severity: EntryIssue['severity'] = 'error',
  ) => issues.push({ code, severity, column });

  const locate = (deviceColumn: 'panel' | 'switch', portColumn: 'port' | 'switchPort') => {
    const [name, text] = [cells[deviceColumn], cells[portColumn]];
    if (!name && !text) return null;
    if (!name || !text) {
      report(name ? 'port_missing' : 'device_missing', name ? portColumn : deviceColumn);
      return null;
    }
    const device = findDevice(edit, name, options.rackId);
    if (typeof device === 'string') {
      report(device === 'unknown' ? 'unknown_device' : 'ambiguous_device', deviceColumn);
      return null;
    }
    const port = findPort(edit, device, text);
    if (!port) report('unknown_port', portColumn);
    else if (portColumn === 'port' && !port.pairedPortId) report('not_a_panel', deviceColumn);
    return port && { device, port };
  };
  const panel = locate('panel', 'port');
  const other = locate('switch', 'switchPort');
  const panelPort = panel?.port ?? null;
  const switchPort = other?.port ?? null;

  const kind = parseEndpointKind(cells.kind);
  if (cells.kind && !kind) report('kind_unknown', 'kind');
  const mac = normalizeMac(cells.mac);
  if (cells.mac && !mac) report('mac_invalid', 'mac');
  const ip = zDevice.shape.managementIp.safeParse(cells.ip).success ? cells.ip : null;
  if (cells.ip && !ip) report('ip_invalid', 'ip');
  if (!cells.endpoint && (cells.mac || cells.ip || cells.kind)) report('name_missing', 'endpoint');
  if (looksLikeSecret(cells.endpoint) || looksLikeSecret(cells.label)) {
    report('looks_like_secret', looksLikeSecret(cells.label) ? 'label' : 'endpoint', 'warning');
  }

  // The rear of a panel is where the fixed cabling comes in.
  const rear = panelPort?.pairedPortId ?? null;
  const fixed = Boolean(cells.outlet || cells.endpoint || cells.label);
  if (rear && fixed && edit.endAt(rear)) report('port_in_use', 'port');
  if (switchPort && edit.endAt(switchPort.id)) report('port_in_use', 'switchPort');
  if (panelPort && switchPort && edit.endAt(panelPort.id)) report('port_in_use', 'port');
  const parts = [panelPort, switchPort, cells.outlet, cells.endpoint].filter(Boolean).length;
  if (issues.length === 0 && parts < 2 && !(panelPort && cells.label)) {
    report('nothing_to_connect', panelPort ? 'port' : cells.outlet ? 'outlet' : 'endpoint');
  }

  const fits = (a: ConnectionEnd | null, b: ConnectionEnd | null) =>
    !a || !b || likelyCableKind({ ...a, inUse: false }, [{ ...b, inUse: false }]) !== null;
  const far = cells.outlet ? future('idc') : cells.endpoint ? future('rj45') : null;
  if (rear && !fits(edit.plug(rear), far)) report('does_not_fit', 'port');
  const near = panelPort ? edit.plug(panelPort.id) : far;
  if (switchPort && !fits(near, edit.plug(switchPort.id))) report('does_not_fit', 'switchPort');

  const rackId = panel?.device.rackId ?? other?.device.rackId ?? options.rackId;
  const siteId = (rackId && edit.get('racks', rackId)?.siteId) || (edit.all('sites')[0]?.id ?? null);
  return { issues, panelPort, switchPort, siteId, kind: kind ?? 'other', mac, ip };
}

function carryOut(edit: Edit, cells: EntryRow, plan: RowPlan, options: EntryOptions): EntryResult['added'] {
  const added = { room: 0, endpoint: 0, cable: 0 };
  const { panelPort, switchPort, siteId } = plan;

  const roomFor = (name: string): Room | null => {
    if (!name || !siteId) return null;
    const known = edit.all('rooms').find((r) => r.siteId === siteId && same(r.name, name));
    if (known) return known;
    added.room++;
    return edit.addRoom(siteId, { name });
  };
  const room = roomFor(cells.room);

  // The front of an outlet is used by the endpoint, its rear by the fixed cable.
  const needsFront = cells.endpoint !== '';
  const needsBack = panelPort !== null || switchPort !== null;
  /** The endpoint with this name in this room, with a free connection. Made when it is not there yet. */
  const endpointFor = (name: string, outlet: boolean) => {
    const known = edit
      .all('endpoints')
      .find(
        (e) =>
          same(e.name, name) &&
          (e.kind === 'wall_outlet') === outlet &&
          (!room || !e.roomId || e.roomId === room.id),
      );
    if (known) {
      const free = edit
        .portsOf(known.id)
        .find(
          (p) =>
            !p.modelKey.endsWith(':back') &&
            !(needsFront && edit.endAt(p.id)) &&
            !(needsBack && p.pairedPortId && edit.endAt(p.pairedPortId)),
        );
      return { endpoint: known, port: free ?? (edit.addEndpointPort(known)[0] as Port) };
    }
    added.endpoint++;
    const { endpoint, ports } = edit.addEndpoint({
      name,
      kind: outlet ? 'wall_outlet' : plan.kind,
      roomId: room?.id ?? null,
    });
    return { endpoint, port: ports[0] as Port };
  };
  const complete = (endpoint: Endpoint) =>
    edit.update('endpoints', endpoint.id, {
      ...(!endpoint.mac && plan.mac && { mac: plan.mac }),
      ...(!endpoint.ip && plan.ip && { ip: plan.ip }),
      ...(!endpoint.roomId && room && { roomId: room.id }),
      ...(endpoint.kind === 'other' && plan.kind !== 'other' && { kind: plan.kind }),
    });

  const outlet = cells.outlet ? endpointFor(cells.outlet, true) : null;
  const target = cells.endpoint ? endpointFor(cells.endpoint, false) : null;
  if (target) complete(target.endpoint);

  const connect = (from: string, to: string | null, label: string, wanted: CableKind | null) => {
    const [a, b] = [edit.plug(from), to ? edit.plug(to) : null];
    if (!a) return;
    const chosen = wanted && !checkConnection(wanted, a, b ? [b] : []).some((i) => i.severity === 'error');
    const kind = chosen ? wanted : likelyCableKind(a, b ? [b] : []);
    if (!kind) return;
    added.cable++;
    edit.connect(from, to, {
      kind,
      color: defaultColor(kind),
      label,
      status: to ? options.status : 'unknown',
    });
  };

  // The fixed cable, from the rear of the panel to the outlet or straight to the endpoint.
  const outletBack = outlet?.port.pairedPortId ?? null;
  const far = outletBack ?? target?.port.id ?? null;
  const rear = panelPort?.pairedPortId;
  if (rear && (far || cells.label)) connect(rear, far, cells.label, options.kind);
  if (outlet && target) connect(outlet.port.id, target.port.id, '', null);
  if (switchPort) {
    const near = panelPort?.id ?? far;
    if (near) connect(near, switchPort.id, panelPort ? '' : cells.label, null);
  }
  return added;
}
