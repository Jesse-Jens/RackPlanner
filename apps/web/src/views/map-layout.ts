import { type NetworkIndex, type RackLink, rackLinks } from '@rackplanner/core';
import type { Device, Dossier, Rack, RackRow, Room, Site } from '@rackplanner/schema';

/** Positions of everything on the overview map, in drawing units. No React, so it can be tested. */

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface RackBox extends Box {
  rack: Rack;
  devices: readonly Device[];
}
export interface RowBox extends Box {
  row: RackRow;
  racks: RackBox[];
}
export interface RoomBox extends Box {
  room: Room;
  rows: RowBox[];
  endpoints: number;
}
export interface SiteBox extends Box {
  site: Site;
  rooms: RoomBox[];
}
export interface LinkLine {
  link: RackLink;
  id: string;
  path: string;
  /** "2× glas OS2", around the middle of the line. */
  label: Box & { text: string };
}
export interface MapLayout {
  w: number;
  h: number;
  sites: SiteBox[];
  links: LinkLine[];
}

export const PX_PER_U = 4.2;
export const RACK_W = 92;
export const RACK_HEAD = 24;
const GAP = 14;
const ROOM_HEAD = 50;
const SITE_HEAD = 58;
const PAD = 18;
const ROOM_MIN_W = 190;
const MAX_W = 1080;
/** Space above the racks for the lines between them. */
const LINE_ROOM = 54;

const collator = new Intl.Collator('nl', { numeric: true });
const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name);

function layoutRoom(net: NetworkIndex, dossier: Dossier, room: Room): RoomBox {
  const rows: RowBox[] = [];
  let y = ROOM_HEAD;
  const ordered = dossier.rackRows
    .filter((r) => r.roomId === room.id)
    .toSorted((a, b) => a.sortOrder - b.sortOrder);
  for (const row of ordered) {
    const racks = dossier.racks
      .filter((r) => r.rowId === row.id)
      .toSorted((a, b) => a.positionInRow - b.positionInRow);
    const tallest = Math.max(0, ...racks.map((r) => r.heightU));
    const h = racks.length > 0 ? LINE_ROOM + RACK_HEAD + tallest * PX_PER_U + 22 : 40;
    rows.push({
      row,
      x: PAD,
      y,
      w: Math.max(racks.length * (RACK_W + GAP) - GAP, 120),
      h,
      racks: racks.map((rack, i) => {
        const height = RACK_HEAD + rack.heightU * PX_PER_U;
        return {
          rack,
          devices: net.devicesByRack.get(rack.id) ?? [],
          x: PAD + i * (RACK_W + GAP),
          // Racks stand on the same floor.
          y: y + LINE_ROOM + RACK_HEAD + tallest * PX_PER_U - height,
          w: RACK_W,
          h: height,
        };
      }),
    });
    y += h;
  }
  return {
    room,
    rows,
    endpoints: dossier.endpoints.filter((e) => e.roomId === room.id && e.kind !== 'wall_outlet').length,
    x: 0,
    y: 0,
    w: Math.max(ROOM_MIN_W, ...rows.map((r) => r.w + 2 * PAD)),
    h: y + PAD,
  };
}

function shift<T extends Box>(box: T, dx: number, dy: number): T {
  return { ...box, x: box.x + dx, y: box.y + dy };
}

const LABEL_H = 22;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function layoutMap(
  net: NetworkIndex,
  dossier: Dossier,
  textOf: (link: RackLink) => string,
): MapLayout {
  const sites: SiteBox[] = [];
  let y = 0;
  let width = 0;
  for (const site of dossier.sites.toSorted(byName)) {
    const rooms: RoomBox[] = [];
    let [x, top, lineH, siteW] = [PAD, y + SITE_HEAD, 0, 320];
    const own = dossier.rooms
      .filter((r) => r.siteId === site.id)
      .map((r) => layoutRoom(net, dossier, r))
      // Rooms with racks first, because that is what the lines run between.
      .toSorted((a, b) => Number(b.rows.length > 0) - Number(a.rows.length > 0) || byName(a.room, b.room));
    for (const room of own) {
      if (x > PAD && x + room.w + PAD > MAX_W) {
        x = PAD;
        top += lineH + GAP;
        lineH = 0;
      }
      const [dx, dy] = [x, top];
      rooms.push({
        ...shift(room, dx, dy),
        rows: room.rows.map((row) => ({
          ...shift(row, dx, dy),
          racks: row.racks.map((r) => shift(r, dx, dy)),
        })),
      });
      x += room.w + GAP;
      lineH = Math.max(lineH, room.h);
      siteW = Math.max(siteW, x - GAP + PAD);
    }
    const h = top + lineH + PAD - y;
    sites.push({ site, rooms, x: 0, y, w: siteW, h });
    width = Math.max(width, siteW);
    y += h + 24;
  }

  const boxes = new Map(
    sites
      .flatMap((s) => s.rooms.flatMap((r) => r.rows.flatMap((row) => row.racks)))
      .map((b) => [b.rack.id, b]),
  );
  const links: LinkLine[] = [];
  const pairs = rackLinks(net).flatMap((link) => {
    const [a, b] = link.rackIds
      .flatMap((id) => boxes.get(id) ?? [])
      .toSorted((p, q) => p.x - q.x || p.y - q.y);
    return a && b ? [{ link, a, b, distance: b.x - a.x }] : [];
  });
  // Short lines first; a longer one goes over them when their labels would touch.
  for (const { link, a, b, distance } of pairs.toSorted((p, q) => p.distance - q.distance)) {
    const [x1, x2] = [a.x + a.w / 2, b.x + b.w / 2];
    const text = textOf(link);
    const w = text.length * 6.6 + 16;
    let peak = Math.min(a.y, b.y) - Math.min(20 + distance * 0.04, 40);
    const place = () => {
      // A cubic curve reaches three quarters of the way to its control points.
      const middle = 0.125 * a.y + 0.75 * peak + 0.125 * b.y;
      return { x: (x1 + x2) / 2 - w / 2, y: middle - LABEL_H / 2, w, h: LABEL_H };
    };
    let label = place();
    while (links.some((l) => overlaps(l.label, label))) {
      peak -= 8;
      label = place();
    }
    links.push({
      link,
      id: link.rackIds.join('|'),
      path: `M ${x1} ${a.y} C ${x1} ${peak}, ${x2} ${peak}, ${x2} ${b.y}`,
      label: { ...label, text },
    });
  }
  return { w: width, h: Math.max(y - 24, 0), sites, links };
}
