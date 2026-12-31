import type { Device, DeviceModelDefinition, Rack } from '@rackplanner/schema';
import { cachedLayout, faceHeightMm, isVertical } from './layout.ts';
import { U_MM } from './units.ts';

export type RackSpace = Pick<
  Rack,
  'heightU' | 'railDistanceMm' | 'frontRailToDoorMm' | 'rearRailToDoorMm' | 'cableClearanceMm'
>;

export type PlacedItem = Pick<Device, 'id' | 'mount' | 'positionU' | 'shelfDeviceId' | 'xMm'> & {
  model: DeviceModelDefinition;
};

/** "unverifiable" is never the same as "fine": the data needed for the check is missing. */
export type Severity = 'error' | 'warning' | 'unverifiable';

export type PlacementIssue =
  | { code: 'model_layout_invalid'; severity: 'error'; deviceId: string }
  | { code: 'position_required'; severity: 'error'; deviceId: string }
  | { code: 'outside_rack'; severity: 'error'; deviceId: string }
  /** An upright power strip on the rails, or something else hung upright. */
  | { code: 'mount_impossible'; severity: 'error'; deviceId: string }
  | { code: 'side_occupied'; severity: 'error'; deviceId: string; otherId: string }
  | { code: 'size_unknown'; severity: 'unverifiable'; deviceId: string }
  | { code: 'shelf_missing'; severity: 'error'; deviceId: string }
  | { code: 'shelf_overlap'; severity: 'error'; deviceId: string; otherId: string }
  | { code: 'u_occupied'; severity: 'error'; deviceId: string; otherId: string; u: number }
  | {
      code: 'depth_conflict';
      severity: 'error';
      deviceId: string;
      otherId: string;
      u: number;
      neededMm: number;
      availableMm: number;
    }
  | { code: 'hits_door'; severity: 'error'; deviceId: string; depthMm: number; availableMm: number }
  | { code: 'deeper_than_rails'; severity: 'warning'; deviceId: string; depthMm: number; availableMm: number }
  | {
      code: 'deeper_than_door_space';
      severity: 'warning';
      deviceId: string;
      depthMm: number;
      availableMm: number;
    }
  | { code: 'depth_unknown'; severity: 'unverifiable'; deviceId: string; otherId: string | null };

export type Side = 'front' | 'rear' | 'both' | 'none';

/** Which rails an item takes up. A device on a shelf follows its shelf. */
export function sideOf(item: PlacedItem, items: readonly PlacedItem[]): Side {
  if (item.mount === 'vertical_rear') return 'none';
  if (item.mount !== 'shelf') return item.mount;
  const shelf = items.find((d) => d.id === item.shelfDeviceId);
  return shelf && shelf.mount !== 'shelf' ? sideOf(shelf, items) : 'front';
}

/** Rack units a model takes up. Something without rack units needs the ones its height reaches into. */
export function occupiedU(model: DeviceModelDefinition): number {
  return model.uHeight || Math.max(1, Math.ceil((faceHeightMm(model) - 0.5) / U_MM));
}

/** Lowest and highest U, or null when the item does not use any (vertical PDU). */
export function uRange(
  item: Pick<PlacedItem, 'mount' | 'positionU' | 'model'>,
): { low: number; high: number } | null {
  if (item.mount === 'vertical_rear' || item.positionU === null) return null;
  return { low: item.positionU, high: item.positionU + occupiedU(item.model) - 1 };
}

/** Which side of the rack an upright power strip hangs on, seen from the front. */
export const verticalSide = (item: Pick<PlacedItem, 'xMm'>): -1 | 1 => ((item.xMm ?? 1) < 0 ? -1 : 1);

/** Depth two devices need when they sit back to back at the same height. */
export function neededDepthMm(
  rack: Pick<RackSpace, 'cableClearanceMm'>,
  a: DeviceModelDefinition,
  b: DeviceModelDefinition,
): number | null {
  if (a.depthMm === null || b.depthMm === null) return null;
  const clearance = Math.max(rack.cableClearanceMm, (a.backClearanceMm ?? 0) + (b.backClearanceMm ?? 0));
  return a.depthMm + b.depthMm + clearance;
}

function checkShelf(item: PlacedItem, items: readonly PlacedItem[]): PlacementIssue[] {
  const shelf = items.find((d) => d.id === item.shelfDeviceId);
  if (shelf?.model.category !== 'shelf' || item.positionU !== shelf.positionU) {
    return [{ code: 'shelf_missing', severity: 'error', deviceId: item.id }];
  }
  const left = item.xMm ?? 0;
  const guessed = (o: PlacedItem) => o.model.approximateSizes?.includes('width') ?? false;
  const issues = items
    .filter((o) => o.id !== item.id && o.mount === 'shelf' && o.shelfDeviceId === shelf.id)
    .filter((o) => left < (o.xMm ?? 0) + o.model.widthMm && (o.xMm ?? 0) < left + item.model.widthMm)
    .map(
      (o): PlacementIssue => ({
        code: 'shelf_overlap',
        severity: 'error',
        deviceId: item.id,
        otherId: o.id,
      }),
    );
  if (guessed(item)) issues.push({ code: 'size_unknown', severity: 'unverifiable', deviceId: item.id });
  return issues;
}

/** Room between the ends of a shelf; the same measure as in `devicePose`. */
export const SHELF_WIDTH_MM = 442;

/** The first free place on a shelf, from the left, or null when it is full. */
export function freeOnShelf(shelf: PlacedItem, items: readonly PlacedItem[], widthMm: number): number | null {
  const taken = items
    .filter((o) => o.mount === 'shelf' && o.shelfDeviceId === shelf.id)
    .map((o) => [o.xMm ?? 0, (o.xMm ?? 0) + o.model.widthMm] as const)
    .toSorted((a, b) => a[0] - b[0]);
  const gap = 6;
  let x = 0;
  for (const [left, right] of taken) {
    if (x + widthMm <= left) break;
    x = Math.max(x, right + gap);
  }
  return x + widthMm <= SHELF_WIDTH_MM ? x : null;
}

/** An upright power strip only gets in the way of others on the same side of the rack. */
function checkVertical(rack: RackSpace, item: PlacedItem, items: readonly PlacedItem[]): PlacementIssue[] {
  const deviceId = item.id;
  const { model } = item;
  const extent = (p: PlacedItem) => {
    const bottom = ((p.positionU ?? 1) - 1) * U_MM;
    return [bottom, bottom + faceHeightMm(p.model)] as const;
  };
  const issues: PlacementIssue[] = [];
  const [low, high] = extent(item);
  if (model.approximateSizes?.includes('height')) {
    issues.push({ code: 'size_unknown', severity: 'unverifiable', deviceId });
  } else if (high > rack.heightU * U_MM + 0.5) {
    issues.push({ code: 'outside_rack', severity: 'error', deviceId });
  }
  for (const other of items) {
    if (
      other.id === deviceId ||
      other.mount !== 'vertical_rear' ||
      verticalSide(other) !== verticalSide(item)
    )
      continue;
    const [otherLow, otherHigh] = extent(other);
    if (low < otherHigh - 0.5 && otherLow < high - 0.5) {
      issues.push({ code: 'side_occupied', severity: 'error', deviceId, otherId: other.id });
    }
  }
  const availableMm = rack.rearRailToDoorMm;
  if (model.depthMm === null) {
    issues.push({ code: 'depth_unknown', severity: 'unverifiable', deviceId, otherId: null });
  } else if (availableMm !== null && model.depthMm > availableMm) {
    const { depthMm } = model;
    issues.push({ code: 'deeper_than_door_space', severity: 'warning', deviceId, depthMm, availableMm });
  }
  return issues;
}

/** Depth of one device on its own, against the opposite rails and the door behind them. */
function checkOwnDepth(rack: RackSpace, item: PlacedItem, side: Side): PlacementIssue[] {
  const depthMm = item.model.depthMm;
  if (depthMm === null) {
    return [{ code: 'depth_unknown', severity: 'unverifiable', deviceId: item.id, otherId: null }];
  }
  const behind = side === 'rear' ? rack.frontRailToDoorMm : rack.rearRailToDoorMm;
  if (behind !== null && depthMm > rack.railDistanceMm + behind) {
    const availableMm = rack.railDistanceMm + behind;
    return [{ code: 'hits_door', severity: 'error', deviceId: item.id, depthMm, availableMm }];
  }
  if (depthMm > rack.railDistanceMm) {
    const availableMm = rack.railDistanceMm;
    return [{ code: 'deeper_than_rails', severity: 'warning', deviceId: item.id, depthMm, availableMm }];
  }
  return [];
}

function checkPair(
  rack: RackSpace,
  item: PlacedItem,
  side: Side,
  other: PlacedItem,
  otherSide: Side,
): PlacementIssue[] {
  const a = uRange(item);
  const b = uRange(other);
  if (!a || !b || a.low > b.high || b.low > a.high) return [];
  if (item.shelfDeviceId === other.id || other.shelfDeviceId === item.id) return [];
  if (item.mount === 'shelf' && other.mount === 'shelf' && item.shelfDeviceId === other.shelfDeviceId)
    return [];

  const u = Math.max(a.low, b.low);
  const ids = { deviceId: item.id, otherId: other.id };
  if (side === 'both' || otherSide === 'both' || side === otherSide) {
    return [{ code: 'u_occupied', severity: 'error', ...ids, u }];
  }
  const neededMm = neededDepthMm(rack, item.model, other.model);
  if (neededMm === null) return [{ code: 'depth_unknown', severity: 'unverifiable', ...ids }];
  if (neededMm > rack.railDistanceMm) {
    return [
      { code: 'depth_conflict', severity: 'error', ...ids, u, neededMm, availableMm: rack.railDistanceMm },
    ];
  }
  return [];
}

/** Everything that is wrong with, or cannot be verified about, one device in a rack. */
export function checkPlacement(
  rack: RackSpace,
  items: readonly PlacedItem[],
  candidate: PlacedItem,
): PlacementIssue[] {
  const deviceId = candidate.id;
  if (cachedLayout(candidate.model).issues.length > 0) {
    return [{ code: 'model_layout_invalid', severity: 'error', deviceId }];
  }
  if ((candidate.mount === 'vertical_rear') !== isVertical(candidate.model)) {
    return [{ code: 'mount_impossible', severity: 'error', deviceId }];
  }
  if (candidate.mount === 'vertical_rear') return checkVertical(rack, candidate, items);
  const range = uRange(candidate);
  if (!range) return [{ code: 'position_required', severity: 'error', deviceId }];
  if (range.low < 1 || range.high > rack.heightU)
    return [{ code: 'outside_rack', severity: 'error', deviceId }];

  const others = items.filter((d) => d.id !== deviceId);
  const all = [...others, candidate];
  const side = sideOf(candidate, all);
  const issues: PlacementIssue[] = candidate.mount === 'shelf' ? checkShelf(candidate, all) : [];
  issues.push(...checkOwnDepth(rack, candidate, side));
  for (const other of others) issues.push(...checkPair(rack, candidate, side, other, sideOf(other, all)));

  // An unknown depth next to an opposite device is the more useful message; drop the generic one.
  const specific = issues.some((i) => i.code === 'depth_unknown' && i.otherId !== null);
  return specific ? issues.filter((i) => i.code !== 'depth_unknown' || i.otherId !== null) : issues;
}

export function isPlaceable(issues: readonly PlacementIssue[]): boolean {
  return issues.every((i) => i.severity !== 'error');
}

/** All issues in a rack, with every conflicting pair reported once. */
export function checkRack(rack: RackSpace, items: readonly PlacedItem[]): PlacementIssue[] {
  const seen = new Set<string>();
  return items.flatMap((item) =>
    checkPlacement(rack, items, item).filter((issue) => {
      const pair =
        'otherId' in issue && issue.otherId ? [issue.deviceId, issue.otherId].toSorted() : [issue.deviceId];
      const key = `${issue.code}|${pair.join('|')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}

export type FreeDepth =
  | { status: 'occupied'; byId: string }
  | { status: 'free'; maxDepthMm: number; oppositeId: string | null }
  | { status: 'unverifiable'; oppositeId: string };

/** Depth left for a new device at one U on one side, not counting its own back clearance. */
export function freeDepthAt(
  rack: RackSpace,
  items: readonly PlacedItem[],
  u: number,
  side: 'front' | 'rear',
): FreeDepth {
  let maxDepthMm = rack.railDistanceMm;
  let oppositeId: string | null = null;
  let unknownId: string | null = null;
  for (const item of items) {
    const range = uRange(item);
    if (!range || u < range.low || u > range.high) continue;
    const itemSide = sideOf(item, items);
    if (itemSide === 'both' || itemSide === side) return { status: 'occupied', byId: item.id };
    if (item.model.depthMm === null) {
      unknownId = item.id;
      continue;
    }
    const left =
      rack.railDistanceMm -
      item.model.depthMm -
      Math.max(rack.cableClearanceMm, item.model.backClearanceMm ?? 0);
    if (left < maxDepthMm) {
      maxDepthMm = Math.max(0, left);
      oppositeId = item.id;
    }
  }
  if (unknownId) return { status: 'unverifiable', oppositeId: unknownId };
  return { status: 'free', maxDepthMm, oppositeId };
}
