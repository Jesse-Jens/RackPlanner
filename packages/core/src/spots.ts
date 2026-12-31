import type { Device, DeviceCategory, DeviceModelDefinition, Face } from '@rackplanner/schema';
import { isVertical } from './layout.ts';
import {
  checkPlacement,
  freeOnShelf,
  isPlaceable,
  occupiedU,
  type PlacedItem,
  type RackSpace,
  SHELF_WIDTH_MM,
  sideOf,
  uRange,
} from './placement.ts';
import { HALF_FRONT_MM, U_MM } from './units.ts';

/** Where in a rack a device goes when it is dragged, copied or added without choosing a place. */

export type Spot = Pick<Device, 'mount' | 'positionU' | 'shelfDeviceId' | 'xMm'>;

const rails = (mount: Spot['mount'], positionU: number): Spot => ({
  mount,
  positionU,
  shelfDeviceId: null,
  xMm: null,
});
const beside = (xMm: number, positionU = 1): Spot => ({
  mount: 'vertical_rear',
  positionU,
  shelfDeviceId: null,
  xMm,
});

/** The place that belongs to where something is let go. Whether it fits there is another question. */
export function dropSpot(
  rack: RackSpace,
  items: readonly PlacedItem[],
  item: Pick<PlacedItem, 'id' | 'model'> & Partial<Spot>,
  at: {
    side: Face;
    /** Height of the pointer and of the bottom of the device, from the bottom of the rails. */
    pointerMm: number;
    bottomMm: number;
    /** Middle of the device, seen from the front of the rack. */
    centerMm: number;
  },
): Spot {
  const { model } = item;
  if (isVertical(model)) return beside(at.centerMm < 0 ? -1 : 1, item.positionU ?? 1);
  const u = Math.floor(at.pointerMm / U_MM) + 1;
  const shelf = items.find((d) => {
    const range = d.model.category === 'shelf' && d.id !== item.id ? uRange(d) : null;
    return range && u >= range.low && u <= range.high && sideOf(d, items) === at.side;
  });
  if (shelf && !model.ears) {
    const facing = at.side === 'front' ? 1 : -1;
    const left = facing * at.centerMm + HALF_FRONT_MM - 20 - model.widthMm / 2;
    const xMm = Math.round(Math.max(0, Math.min(left, SHELF_WIDTH_MM - model.widthMm)));
    return { mount: 'shelf', positionU: shelf.positionU, shelfDeviceId: shelf.id, xMm };
  }
  const highest = rack.heightU - occupiedU(model) + 1;
  const low = Math.max(1, Math.min(Math.round(at.bottomMm / U_MM) + 1, highest));
  return rails(item.mount === 'both' ? 'both' : at.side, low);
}

/** The first place that is free: on a shelf when it has no ears, otherwise from the top of the front. */
export function firstSpot(
  rack: RackSpace,
  items: readonly PlacedItem[],
  model: DeviceModelDefinition,
): Spot | null {
  const fits = (spot: Spot) => isPlaceable(checkPlacement(rack, items, { ...spot, id: 'new', model }));
  if (isVertical(model)) return [beside(-1), beside(1)].find(fits) ?? null;
  const onShelves = model.ears
    ? []
    : items.flatMap((shelf): Spot[] => {
        const xMm = shelf.model.category === 'shelf' ? freeOnShelf(shelf, items, model.widthMm) : null;
        if (xMm === null) return [];
        return [{ mount: 'shelf', positionU: shelf.positionU, shelfDeviceId: shelf.id, xMm }];
      });
  const down = Array.from({ length: rack.heightU }, (_, i) => rack.heightU - i);
  return [...onShelves, ...down.map((u) => rails('front', u))].find(fits) ?? null;
}

/** The closest place where another one of these fits: below first, then above. */
export function spotForCopy(
  rack: RackSpace,
  items: readonly PlacedItem[],
  original: PlacedItem,
): Spot | null {
  const { mount, positionU, shelfDeviceId, model } = original;
  const fits = (spot: Spot) => isPlaceable(checkPlacement(rack, items, { ...spot, id: 'copy', model }));
  if (mount === 'vertical_rear') return firstSpot(rack, items, model);
  if (mount === 'shelf') {
    const shelf = items.find((d) => d.id === shelfDeviceId);
    const xMm = shelf ? freeOnShelf(shelf, items, model.widthMm) : null;
    return xMm === null ? null : { mount, positionU, shelfDeviceId, xMm };
  }
  const from = positionU ?? 1;
  return (
    Array.from({ length: rack.heightU }, (_, i) => i + 1)
      .toSorted((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b)
      .map((u) => rails(mount, u))
      .find(fits) ?? null
  );
}

/** The next place up or down where this device fits, skipping what is in the way. */
export function spotAbove(
  rack: RackSpace,
  items: readonly PlacedItem[],
  item: PlacedItem,
  direction: 1 | -1,
): Spot | null {
  if (item.positionU === null || item.mount === 'shelf' || item.mount === 'vertical_rear') return null;
  for (let u = item.positionU + direction; u >= 1 && u <= rack.heightU; u += direction) {
    const spot = rails(item.mount, u);
    if (isPlaceable(checkPlacement(rack, items, { ...item, ...spot }))) return spot;
  }
  return null;
}

const PREFIXES: Record<DeviceCategory, string> = {
  switch: 'SW',
  gateway: 'GW',
  router: 'RT',
  server: 'SRV',
  storage: 'NAS',
  patch_panel: 'PP',
  fiber_panel: 'FP',
  cable_manager: 'CM',
  brush_panel: 'BR',
  blank: 'BL',
  shelf: 'SH',
  drawer: 'DR',
  pdu: 'PDU',
  ups: 'UPS',
  chassis: 'CH',
  other: 'DEV',
};

/** A short name for a new device, such as "SW2", because people type these names in tables and on labels. */
export function suggestName(category: DeviceCategory, taken: Iterable<{ name: string }>): string {
  const names = new Set([...taken].map((d) => d.name.trim().toUpperCase()));
  for (let n = 1; ; n++) {
    const name = `${PREFIXES[category]}${n}`;
    if (!names.has(name)) return name;
  }
}
