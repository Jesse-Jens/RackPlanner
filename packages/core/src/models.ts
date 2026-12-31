import type {
  Device,
  DeviceModelDefinition,
  LibraryModel,
  ModelSummary,
  ModuleDefinition,
  Port,
  PortType,
} from '@rackplanner/schema';
import { sameConnector } from './connect.ts';
import { layoutModel } from './layout.ts';
import type { NetworkIndex } from './network.ts';

/** The definition with another module in one of its bays, or with that bay empty. */
export function withModule(
  model: DeviceModelDefinition,
  bayId: string,
  module: ModuleDefinition | null,
): DeviceModelDefinition {
  return {
    ...model,
    moduleBays: model.moduleBays.map((bay) => (bay.id === bayId ? { ...bay, module } : bay)),
  };
}

/** What was added on site to a placed device does not belong to its model. */
function bare(model: DeviceModelDefinition): DeviceModelDefinition {
  return { ...model, moduleBays: model.moduleBays.map(({ module: _, ...bay }) => bay) };
}

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return Object.fromEntries(entries.toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
};
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/**
 * The library definition for a device that is already in a rack: installed modules and a depth that was
 * measured there are kept.
 */
export function updatedModel(
  placed: DeviceModelDefinition,
  library: DeviceModelDefinition,
): DeviceModelDefinition {
  const modules = new Map(placed.moduleBays.map((bay) => [bay.id, bay.module]));
  const measured = placed.depthSource === 'measured' && library.depthSource !== 'measured';
  return {
    ...library,
    ...(measured && { depthMm: placed.depthMm, depthSource: placed.depthSource }),
    moduleBays: library.moduleBays.map((bay) => {
      const module = modules.get(bay.id);
      return module ? { ...bay, module } : bay;
    }),
  };
}

/** True when the library has something new for this device. */
export function hasNewerModel(placed: DeviceModelDefinition, library: DeviceModelDefinition): boolean {
  return !same(bare(updatedModel(placed, library)), bare(placed));
}

/** Ports with a cable that would have no place any more after a change of the model. */
export function lostPorts(net: NetworkIndex, device: Device, model: DeviceModelDefinition): Port[] {
  const wanted = new Map(layoutModel(model).ports.map((p) => [p.key, p]));
  return (net.portsByOwner.get(device.id) ?? []).filter((port) => {
    const next = wanted.get(port.modelKey);
    return net.endByPort.has(port.id) && !(next && sameConnector(port.portType, next.portType));
  });
}

/** Number of ports per type, without power and without the rear of panels. */
export function countPorts(model: DeviceModelDefinition): Partial<Record<PortType, number>> {
  const count: Partial<Record<PortType, number>> = {};
  for (const b of model.blocks) {
    if (b.function === 'power_in') continue;
    count[b.portType] = (count[b.portType] ?? 0) + b.count;
  }
  return count;
}

/** The short version of a model for lists. */
export function summarizeModel(model: LibraryModel): ModelSummary {
  const { id, origin, version, modified, definition: d } = model;
  return {
    id,
    origin,
    version,
    modified,
    vendor: d.vendor,
    model: d.model,
    ...(d.partNumber && { partNumber: d.partNumber }),
    category: d.category,
    uHeight: d.uHeight,
    ...(d.heightMm !== undefined && { heightMm: d.heightMm }),
    widthMm: d.widthMm,
    depthMm: d.depthMm,
    depthSource: d.depthSource,
    backClearanceMm: d.backClearanceMm,
    ears: d.ears,
    layoutStatus: d.layoutStatus,
    draft: layoutModel(d).issues.length > 0,
    ports: countPorts(d),
    bays: d.moduleBays.length,
  };
}

/** Enough of a definition to check whether it fits in a rack, before the real one is fetched. */
export function outlineOf(summary: ModelSummary): DeviceModelDefinition {
  const { vendor, model, category, uHeight, heightMm, widthMm, depthMm, depthSource, backClearanceMm, ears } =
    summary;
  return {
    schema: 1,
    vendor,
    model,
    category,
    uHeight,
    ...(heightMm !== undefined && { heightMm }),
    widthMm,
    depthMm,
    depthSource,
    backClearanceMm,
    color: '#888888',
    ears,
    elements: [],
    blocks: [],
    moduleBays: [],
    power: { inlets: [], maxWatts: null, poeBudgetWatts: null },
    layoutStatus: summary.layoutStatus,
  };
}
