import { arrangeBlocks, blockGrid, layoutModel, PORT_SPECS, U_MM } from '@rackplanner/core';
import {
  type DeviceCategory,
  type DeviceModelDefinition,
  type Face,
  type LibraryModel,
  type LibraryModule,
  type ModelElement,
  type ModuleBay,
  type ModuleKind,
  type PortBlock,
  zDeviceModelDefinition,
  zModuleDefinition,
} from '@rackplanner/schema';
import { categoryOf } from './category.ts';
import {
  type BlockPlace,
  blockOf,
  consoleRuns,
  inletType,
  networkRuns,
  outletRuns,
  type PortRun,
  panelRuns,
} from './ports.ts';
import { sizesFrom } from './sizes.ts';
import type { Bay, DeviceType, ModuleType } from './source.ts';

/** Width of the housing between the rails; the sides are hidden behind them, so this is only drawn. */
const CHASSIS_MM = 440;
const LIGHT = '#c9ccd1';
const DARK = '#363b42';
const BLACK = '#1d2025';

const COLORS: Record<string, string> = {
  Ubiquiti: LIGHT,
  Fortinet: '#d5d8dc',
  MikroTik: '#dfe1e4',
  'TP-Link': DARK,
};

/** Where the ports of this kind of device usually are. */
const PORT_FACE: Partial<Record<DeviceCategory, Face>> = {
  server: 'rear',
  storage: 'rear',
  ups: 'rear',
  other: 'rear',
};

const slugId = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || 'x';

const watts = (source: ModuleType) => {
  const draws = (source['power-ports'] ?? []).flatMap((p) => p.maximum_draw ?? []);
  return draws.length > 0 ? Math.max(...draws) || null : null;
};

/** Slots that matter for cables and power. Fans, disks and memory are left out. */
function bayKind(bay: Bay): ModuleKind | null {
  const name = `${bay.name} ${bay.position ?? ''}`;
  if (
    /fan|ft\d|blower|dimm|disk|hdd|ssd|nvme|drive|cpu|processor|raid|riser|backplane|boss|battery/i.test(name)
  ) {
    return null;
  }
  if (/stack|mezz|license|sd card|usb/i.test(name)) return null;
  if (/psu|power|pem|psm|pwr|\bps[- ]?[a-z\d]|\bpm\d/i.test(name)) return 'power';
  if (
    /pcie|pci|ocp|flexlom|ndc|smartslot|slot/i.test(name) &&
    /pcie|pci|ocp|flexlom|ndc|smartslot/i.test(name)
  ) {
    return 'other';
  }
  return 'network';
}

interface Slot {
  bay: Bay;
  kind: ModuleKind;
}

function moduleBay(slot: Slot, face: Face, xMm: number, yMm: number, wMm: number, hMm: number): ModuleBay {
  const { bay, kind } = slot;
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    id: slugId(bay.name),
    name: bay.name.slice(0, 60),
    kind,
    ...(bay.position && { position: bay.position.slice(0, 20) }),
    face,
    xMm: round(xMm),
    yMm: round(yMm),
    wMm: round(wMm),
    hMm: round(hMm),
  };
}

/** Splits long runs into equal parts that each fit on one line of a device. */
function chunks(run: PortRun): PortRun[] {
  const { pitchXMm, pitchYMm, hMm } = PORT_SPECS[run.portType];
  const rows = Math.min(2, Math.floor((U_MM - hMm - 1) / pitchYMm) + 1);
  const most = Math.min(48, Math.floor((CHASSIS_MM - 80) / pitchXMm) * rows);
  const parts = Math.ceil(run.names.length / most);
  const size = Math.ceil(run.names.length / parts);
  return Array.from({ length: parts }, (_, i) => ({
    ...run,
    names: run.names.slice(i * size, (i + 1) * size),
  }));
}

class Blocks {
  readonly list: PortBlock[] = [];
  readonly #used = new Map<string, number>();
  add(runs: readonly PortRun[], name: string, place: BlockPlace): void {
    for (const run of runs.flatMap(chunks)) {
      const n = (this.#used.get(name) ?? 0) + 1;
      this.#used.set(name, n);
      this.list.push(blockOf(run, n === 1 ? name : `${name}-${n}`, place));
    }
  }
}

const PANELS: readonly DeviceCategory[] = ['patch_panel', 'fiber_panel'];
const JACK = {
  portType: 'rj45',
  function: 'passthrough',
  speedMbps: null,
  poeWatts: null,
  rear: 'idc',
} as const satisfies Omit<PortRun, 'names'>;

const isPluggable = (run: PortRun) => PORT_SPECS[run.portType].family === 'cage';

function passiveElements(category: DeviceCategory, uHeight: number): ModelElement[] {
  const height = uHeight * U_MM;
  if (category === 'cable_manager') {
    return Array.from({ length: 5 }, (_, i) => ({
      kind: 'cable-ring',
      face: 'front',
      xMm: 14 + i * 100,
      yMm: 3,
      wMm: 10,
      hMm: height - 6,
    }));
  }
  if (category === 'drawer') {
    return [{ kind: 'label', face: 'front', xMm: 170, yMm: height / 2 - 6, wMm: 100, hMm: 12 }];
  }
  if (category === 'server' || category === 'storage' || category === 'ups') {
    return [{ kind: 'vent', face: 'front', xMm: 20, yMm: 8, wMm: 400, hMm: height - 16 }];
  }
  return [];
}

/** Line cards that lie on top of each other over the whole width, as in a chassis. */
function chassisBays(slots: readonly Slot[], heightMm: number, topMm: number): ModuleBay[] | null {
  const h = (heightMm - topMm - 6) / slots.length;
  if (h < 16) return null;
  return slots.map((slot, i) => moduleBay(slot, 'front', 6, topMm + i * h, CHASSIS_MM - 12, h - 2));
}

/** Bays in a row at the right-hand side, or in more rows on a high device. */
function sideBays(
  slots: readonly Slot[],
  heightMm: number,
  freeMm: number,
  face: Face,
  endMm = 6,
): ModuleBay[] | null {
  if (slots.length === 0) return [];
  const lines = Math.max(1, Math.floor((heightMm + 0.1) / U_MM));
  const perLine = Math.ceil(slots.length / lines);
  const wMm = Math.min(104, freeMm / perLine - 4);
  if (wMm < 32) return null;
  const line = heightMm / lines;
  return slots.map((slot, i) => {
    const x = CHASSIS_MM - endMm - ((i % perLine) + 1) * (wMm + 4) + 4;
    return moduleBay(slot, face, x, Math.floor(i / perLine) * line + 3, wMm, line - 6);
  });
}

/** Keeps ids of bays apart that only differ in signs that ids cannot have. */
function uniqueBays(bays: ModuleBay[], taken: readonly PortBlock[]): ModuleBay[] {
  const used = new Set(taken.map((b) => b.id));
  return bays.map((bay) => {
    let { id } = bay;
    for (let n = 2; used.has(id); n++) id = `${bay.id.slice(0, 36)}-${n}`;
    used.add(id);
    return { ...bay, id };
  });
}

export type Skipped = 'child' | 'no_wired_use' | 'height' | 'does_not_fit' | 'invalid';

function rackDevice(source: DeviceType, category: DeviceCategory): Partial<DeviceModelDefinition> | null {
  const uHeight = Math.ceil(source.u_height);
  const heightMm = uHeight * U_MM;
  const face = PORT_FACE[category] ?? 'front';
  const slots = (source['module-bays'] ?? []).flatMap((bay): Slot[] => {
    const kind = bayKind(bay);
    return kind ? [{ bay, kind }] : [];
  });
  const cards = slots.filter((s) => s.kind === 'network');
  const supplies = slots.filter((s) => s.kind === 'power').slice(0, 8);
  const cardSlots = slots.filter((s) => s.kind === 'other').slice(0, 8);

  // An empty panel for separate jacks: every place becomes a port, because nobody installs 24 modules.
  const jacks: PortRun[] =
    category === 'patch_panel' && !source['front-ports']?.length && cards.length >= 8
      ? [{ ...JACK, names: cards.splice(0).map((s) => s.bay.name) }]
      : [];
  const panel = PANELS.includes(category) ? panelRuns(source) : [];
  const network = [...jacks, ...panel, ...networkRuns(source, false)];
  const small = [...networkRuns(source, true), ...consoleRuns(source)];
  const inlets = (source['power-ports'] ?? []).slice(0, 4).map((p) => inletType(p.type));
  const outlets = outletRuns(source['power-outlets']);

  // Power supplies are on the rear, next to each other from the right.
  const inletMm = inlets.reduce(
    (sum, type) => sum + PORT_SPECS[type].pitchXMm + 6,
    inlets.length > 0 ? 14 : 6,
  );
  const twoRows = source.manufacturer === 'TP-Link' ? ('even-top' as const) : ('odd-top' as const);

  // First everything on its usual side, then the small ports on the rear, then without extra slots.
  for (const [smallFace, withCardSlots] of [
    [face, true],
    ['rear', true],
    ['rear', false],
  ] as const) {
    const front = new Blocks();
    const rear = new Blocks();
    const on = (side: Face) => (side === 'front' ? front : rear);
    on(face).add(
      network.filter((r) => !isPluggable(r)),
      'port',
      { face, alignX: 'left' },
    );
    on(face).add(network.filter(isPluggable), 'uplink', {
      face,
      alignX: category === 'switch' ? 'right' : 'left',
    });
    on(category === 'pdu' ? 'front' : 'rear').add(outlets, 'outlet', {
      face: category === 'pdu' ? 'front' : 'rear',
      alignX: 'left',
    });
    on(smallFace).add(small, 'mgmt', { face: smallFace, alignX: 'left' });

    const many = cards.length > 2 && uHeight > 2 && !category.endsWith('panel');
    const extraSlots = withCardSlots ? cardSlots : [];
    const top = many && front.list.length > 0 ? U_MM : 4;
    const area = { wMm: CHASSIS_MM, hMm: many ? U_MM : heightMm };
    // Room for a display at the left, when there is any.
    const rearArranged = arrangeBlocks(rear.list, { wMm: CHASSIS_MM, hMm: heightMm }, { endMm: inletMm });
    if (!rearArranged) continue;
    for (const startMm of category === 'switch' ? [42, 8] : [8]) {
      for (const cardMm of many || cards.length === 0 || face === 'rear' ? [0] : [108, 84, 60, 44]) {
        const lines = Math.max(1, Math.floor((heightMm + 0.1) / U_MM));
        const reserved = cardMm * Math.ceil(cards.length / lines);
        const arranged = arrangeBlocks(front.list, area, {
          twoRows,
          startMm,
          endMm: reserved > 0 ? reserved + 8 : 8,
        });
        if (!arranged) continue;
        const cardBays = many
          ? chassisBays(cards, heightMm, top)
          : face === 'front'
            ? sideBays(cards, heightMm, reserved, 'front')
            : [];
        if (!cardBays) continue;
        const endMm = supplies.length > 0 ? 6 : inletMm;
        const rearFree = CHASSIS_MM - rearArranged.leftMm - endMm - 6;
        const rearSlots = [...supplies, ...(face === 'rear' ? cards : []), ...extraSlots];
        const rearBays = sideBays(rearSlots, heightMm, rearFree, 'rear', endMm);
        if (!rearBays) continue;
        // Above the cards there is one line for the ports of the chassis itself.
        const onTop = (b: PortBlock): PortBlock => ({
          ...b,
          alignY: 'top',
          offsetYMm: Math.round((U_MM - blockGrid(b).hMm) / 2 - 4),
        });
        const blocks = [...(many ? arranged.blocks.map(onTop) : arranged.blocks), ...rearArranged.blocks];
        return {
          uHeight,
          widthMm: CHASSIS_MM,
          ears: true,
          elements: passiveElements(category, uHeight),
          blocks,
          moduleBays: uniqueBays([...cardBays, ...rearBays], blocks),
          power: {
            inlets: supplies.length > 0 ? [] : (inlets as never),
            maxWatts: watts(source),
            poeBudgetWatts: null,
          },
        };
      }
    }
  }
  return null;
}

/** An upright power strip. NetBox does not know its length, so the drawn one follows from the outlets. */
function uprightStrip(source: DeviceType): Partial<DeviceModelDefinition> | null {
  const blocks = new Blocks();
  blocks.add(outletRuns(source['power-outlets']), 'outlet', { face: 'front', alignX: 'center' });
  const small = new Blocks();
  small.add([...networkRuns(source, true), ...networkRuns(source, false), ...consoleRuns(source)], 'mgmt', {
    face: 'front',
    alignX: 'center',
  });
  let y = 10;
  const placed = [...small.list, ...blocks.list].map((block) => {
    const next: PortBlock = {
      ...block,
      rows: block.count,
      alignY: 'top',
      offsetYMm: Math.round((y - 4) * 10) / 10,
    };
    y += blockGrid(next).hMm + 6;
    return next;
  });
  if (placed.some((b) => b.count > 48)) return null;
  const inlets = (source['power-ports'] ?? []).slice(0, 2).map((p) => inletType(p.type));
  const heightMm = Math.ceil(Math.max(y + inlets.length * 26 + 10, 300));
  return {
    uHeight: 0,
    heightMm,
    widthMm: 56,
    approximateSizes: ['width', 'height'],
    ears: false,
    blocks: placed,
    power: { inlets: inlets as never, maxWatts: watts(source), poeBudgetWatts: null },
  };
}

/** Something for on a shelf. The drawn size follows from the ports, unless the source has the real one. */
function desktopDevice(source: DeviceType): Partial<DeviceModelDefinition> | null {
  const sizes = sizesFrom(source.comments, 0);
  const blocks = new Blocks();
  blocks.add([...networkRuns(source, false), ...networkRuns(source, true), ...consoleRuns(source)], 'port', {
    face: 'front',
    alignX: 'left',
  });
  const heightMm = sizes?.heightMm ?? 40;
  for (const wMm of sizes ? [sizes.widthMm] : [160, 220, 300, 440]) {
    // Without a match in the real size the drawing gets the size it needs.
    const arranged = arrangeBlocks(blocks.list, { wMm, hMm: heightMm });
    const inlets = (source['power-ports'] ?? []).slice(0, 2).map((p) => inletType(p.type));
    if (!arranged || inlets.length * 40 + 14 > wMm) continue;
    return {
      uHeight: 0,
      heightMm,
      widthMm: wMm,
      ...(!sizes && { approximateSizes: ['width', 'height'] }),
      ears: false,
      blocks: arranged.blocks,
      power: { inlets: inlets as never, maxWatts: watts(source), poeBudgetWatts: null },
    };
  }
  return null;
}

const wired = (source: DeviceType) =>
  networkRuns(source, false).reduce((sum, run) => sum + run.names.length, 0);

export function convertDevice(source: DeviceType, reference: string): LibraryModel | Skipped {
  if (source.subdevice_role === 'child') return 'child';
  if (source.u_height > 52) return 'height';
  const category = categoryOf(source);
  const outlets = source['power-outlets']?.length ?? 0;
  const nothing =
    wired(source) === 0 &&
    !outlets &&
    !source['front-ports']?.length &&
    !source['module-bays']?.length &&
    category === 'other';
  if (nothing) return 'no_wired_use';
  if (source.u_height === 0) {
    const ports = wired(source);
    const wifi = source.interfaces?.some((i) => i.type.startsWith('ieee802.11')) ?? false;
    // Access points, phones and cameras are recorded as endpoints, not as devices in a rack.
    if (wifi && ports < 4) return 'no_wired_use';
    const useful =
      outlets >= 4 || ports >= 4 || (ports >= 2 && (category === 'gateway' || category === 'storage'));
    if (!useful) return 'no_wired_use';
  }
  const shape =
    source.u_height > 0
      ? rackDevice(source, category)
      : outlets >= 4 && category === 'pdu'
        ? uprightStrip(source)
        : desktopDevice(source);
  if (!shape) return 'does_not_fit';
  const sizes = sizesFrom(source.comments, Math.ceil(source.u_height));
  const passive = ['blank', 'cable_manager', 'brush_panel'].includes(category);
  const { model, manufacturer, part_number: partNumber } = source;
  const definition = zDeviceModelDefinition.safeParse({
    schema: 1,
    vendor: manufacturer,
    model,
    ...(partNumber && partNumber !== model && { partNumber }),
    category,
    depthMm: sizes?.depthMm ?? null,
    depthSource: sizes ? 'reported' : 'unknown',
    backClearanceMm: passive ? 0 : null,
    color:
      COLORS[manufacturer] ??
      (['pdu', 'ups', 'patch_panel', 'fiber_panel'].includes(category) || passive ? BLACK : DARK),
    layoutStatus: 'approximate',
    ...shape,
    ...(sizes && shape.uHeight !== 0 && { widthMm: Math.max(sizes.widthMm, shape.widthMm ?? 0) }),
  });
  if (!definition.success) return 'invalid';
  if (layoutModel(definition.data).issues.length > 0) return 'does_not_fit';
  return {
    id: `nb-${source.slug}`.slice(0, 64),
    origin: 'netbox',
    version: 1,
    modified: false,
    source: sizes ? `${reference}; sizes from its comments` : reference,
    definition: definition.data,
  };
}

function moduleKind(source: ModuleType): ModuleKind {
  if (source['power-ports']?.length && !source.interfaces?.length) return 'power';
  if (source.interfaces?.length || source['front-ports']?.length) return 'network';
  return /fan/i.test(source.model) ? 'fan' : 'other';
}

/** Null for modules without anything to plug a cable into. */
export function convertModule(source: ModuleType): LibraryModule | null {
  const blocks = new Blocks();
  const network = [...panelRuns(source), ...networkRuns(source, false)];
  blocks.add(
    network.filter((r) => !isPluggable(r)),
    'port',
    { face: 'front', alignX: 'left' },
  );
  blocks.add(network.filter(isPluggable), 'uplink', { face: 'front', alignX: 'left' });
  blocks.add([...networkRuns(source, true), ...consoleRuns(source)], 'mgmt', {
    face: 'front',
    alignX: 'left',
  });
  const inlets = (source['power-ports'] ?? []).slice(0, 2).map(
    (p): PortRun => ({
      portType: inletType(p.type),
      function: 'power_in',
      speedMbps: null,
      poeWatts: null,
      names: [p.name.replaceAll('{module}', '{bay}')],
    }),
  );
  blocks.add(inlets, 'power', { face: 'rear', alignX: 'left' });
  if (blocks.list.length === 0) return null;
  const { model, manufacturer, part_number: partNumber } = source;
  const definition = zModuleDefinition.safeParse({
    schema: 1,
    vendor: manufacturer,
    model,
    ...(partNumber && partNumber !== model && { partNumber }),
    kind: moduleKind(source),
    blocks: blocks.list,
    maxWatts: watts(source),
  });
  if (!definition.success) return null;
  return {
    id: `nbm-${slugId(manufacturer)}-${slugId(model)}`,
    origin: 'netbox',
    definition: definition.data,
  };
}
