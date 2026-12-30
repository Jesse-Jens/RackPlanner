import {
  CABLE_RADIUS_MM,
  type CableRoute,
  cachedLayout,
  type DevicePose,
  devicePose,
  facePoint,
  HALF_FRONT_MM,
  type NetworkIndex,
  RACK_FRONT_MM,
  routeCables,
  rowOffsets,
  smoothRoute,
  U_MM,
  type Vec3,
} from '@rackplanner/core';
import { elementPart, farPart, type Part, PLUG_PARTS, PORT_PARTS, plugFor } from '@rackplanner/library';
import type { Device, DeviceModelDefinition, Face, Rack } from '@rackplanner/schema';

/** Plain description of what has to be drawn. No Three.js in here, so it can be tested without a GPU. */

export type OwnerRef = { deviceId?: string; portId?: string; cableId?: string };

export interface PartInstance extends Vec3, OwnerRef {
  /** Direction the part looks in along z. */
  out: 1 | -1;
  flipped: boolean;
  color?: string;
}

export interface PartGroup {
  part: Part;
  items: PartInstance[];
}

export interface SolidBox extends Vec3, OwnerRef {
  w: number;
  h: number;
  d: number;
  color: string;
  metal?: boolean;
}

export interface FaceLabel {
  deviceId: string;
  name: string;
  face: Face;
  pose: DevicePose;
  model: DeviceModelDefinition;
}

export interface RackScene {
  rack: Rack;
  x: number;
  boxes: SolidBox[];
  near: Map<string, PartGroup>;
  far: Map<string, PartGroup>;
  labels: FaceLabel[];
}

export interface DrawnCable {
  cableId: string;
  /** The rack that decides how detailed this cable is drawn. */
  rackId: string;
  color: string;
  radius: number;
  /** With just enough corner points for a view from a distance; also used for picking. */
  points: Vec3[];
  /** Round corners, for close by. */
  finePoints: Vec3[];
  exit: CableRoute['exit'];
}

/** Clickable volume, axis-aligned. */
export interface PickBox extends OwnerRef {
  min: Vec3;
  max: Vec3;
}

export interface SceneData {
  racks: RackScene[];
  cables: DrawnCable[];
  pickPorts: PickBox[];
  pickBodies: PickBox[];
  portCentres: Map<string, Vec3 & { out: 1 | -1; w: number; h: number }>;
  heightMm: number;
  bounds: { min: Vec3; max: Vec3 };
}

const FRAME = '#1c1f24';
const RAIL = '#30353c';

function shade(hex: string, factor: number): string {
  const channel = (i: number) =>
    Math.min(255, Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * factor))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function frameBoxes(rack: Rack, x: number): SolidBox[] {
  const height = rack.heightU * U_MM;
  const front = rack.frontRailToDoorMm ?? 40;
  const rear = rack.rearRailToDoorMm ?? 40;
  const depth = rack.railDistanceMm + front + rear;
  const midZ = (front - rack.railDistanceMm - rear) / 2;
  const boxes: SolidBox[] = [];
  const add = (
    bx: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    metal = false,
  ) => boxes.push({ x: x + bx, y, z, w, h, d, color, metal });

  const closed = rack.type !== 'open_frame';
  const half = rack.widthMm / 2;
  add(0, -45, midZ, rack.widthMm, 70, depth, FRAME);
  if (closed) {
    add(0, height + 25, midZ, rack.widthMm, 30, depth, FRAME);
    for (const sx of [-1, 1]) {
      for (const z of [front - 15, -rack.railDistanceMm - rear + 15]) {
        add(sx * (half - 15), height / 2, z, 30, height + 20, 30, FRAME);
      }
    }
  }
  for (const [z, out] of [
    [0, 1],
    [-rack.railDistanceMm, -1],
  ] as const) {
    for (const sx of [-1, 1]) {
      add(sx * 246, height / 2, z - out, 42, height, 2, RAIL, true);
      add(sx * 262, height / 2, z - out * 16, 10, height, 30, RAIL, true);
      for (let u = 0; u < rack.heightU; u++) {
        for (const hole of [6.35, 22.25, 38.1]) {
          add(sx * 232.5, u * U_MM + hole, z + out * 0.1, 9.5, 9.5, 0.4, '#08090b');
        }
      }
    }
  }
  return boxes;
}

function deviceBoxes(device: Device, pose: DevicePose, x: number): SolidBox[] {
  const { model } = device;
  const cx = x + pose.centerX;
  const cy = pose.bottomY + pose.heightMm / 2;
  const { facing } = pose;
  const h = pose.heightMm - 0.9;
  const owner = { deviceId: device.id };
  const bodyDepth = Math.max(pose.depthMm - 2, 1);
  const bodyZ = pose.frontZ - facing * (2 + bodyDepth / 2);
  const body = shade(model.color, 0.82);
  if (model.category === 'shelf') {
    return [
      {
        ...owner,
        x: cx,
        y: pose.bottomY + 4,
        z: bodyZ,
        w: pose.widthMm,
        h: 3,
        d: bodyDepth,
        color: body,
        metal: true,
      },
      {
        ...owner,
        x: cx,
        y: pose.bottomY + 8,
        z: pose.frontZ - facing,
        w: RACK_FRONT_MM,
        h: 16,
        d: 2,
        color: model.color,
      },
    ];
  }
  const plate = model.ears ? RACK_FRONT_MM : pose.widthMm;
  return [
    { ...owner, x: cx, y: cy, z: bodyZ, w: pose.widthMm, h: h - 0.6, d: bodyDepth, color: body, metal: true },
    { ...owner, x: cx, y: cy, z: pose.frontZ - facing, w: plate, h, d: 2, color: model.color },
  ];
}

function pushPart(groups: Map<string, PartGroup>, key: string, part: () => Part, item: PartInstance): void {
  let group = groups.get(key);
  if (!group) {
    group = { part: part(), items: [] };
    groups.set(key, group);
  }
  group.items.push(item);
}

/** Collects everything visible in one row of racks. */
export function buildScene(net: NetworkIndex, racks: readonly Rack[]): SceneData {
  const offsets = rowOffsets(racks);
  const portCentres: SceneData['portCentres'] = new Map();
  const pickPorts: PickBox[] = [];
  const pickBodies: PickBox[] = [];
  const rackOfPort = new Map<string, RackScene>();

  const scenes = racks.map((rack): RackScene => {
    const x = offsets.get(rack.id) ?? 0;
    const devices = net.devicesByRack.get(rack.id) ?? [];
    const scene: RackScene = {
      rack,
      x,
      boxes: frameBoxes(rack, x),
      near: new Map(),
      far: new Map(),
      labels: [],
    };
    for (const device of devices) {
      const pose = devicePose(rack, device, devices);
      const { model } = device;
      const boxes = deviceBoxes(device, pose, x);
      scene.boxes.push(...boxes);
      for (const b of boxes) {
        pickBodies.push({
          deviceId: device.id,
          min: { x: b.x - b.w / 2, y: b.y - b.h / 2, z: b.z - b.d / 2 },
          max: { x: b.x + b.w / 2, y: b.y + b.h / 2, z: b.z + b.d / 2 },
        });
      }
      for (const face of ['front', 'rear'] as const) {
        scene.labels.push({ deviceId: device.id, name: device.name, face, pose, model });
      }
      for (const element of model.elements) {
        const { kind, wMm, hMm } = element;
        const p = facePoint(pose, element.face, element.xMm + wMm / 2, element.yMm + hMm / 2);
        const item = { ...p, x: p.x + x, flipped: false, deviceId: device.id };
        const key = `element:${kind}:${wMm}x${hMm}`;
        pushPart(scene.near, key, () => elementPart(kind, wMm, hMm), item);
        if (kind === 'cable-ring' || kind === 'drive-bay') {
          pushPart(scene.far, key, () => elementPart(kind, wMm, hMm), item);
        }
      }
      const byKey = new Map((net.portsByOwner.get(device.id) ?? []).map((p) => [p.modelKey, p]));
      for (const placed of cachedLayout(model).ports) {
        const port = byKey.get(placed.key);
        const p = facePoint(pose, placed.face, placed.xMm, placed.yMm);
        const item: PartInstance = {
          ...p,
          x: p.x + x,
          flipped: placed.flipped,
          deviceId: device.id,
          ...(port && { portId: port.id }),
        };
        const { portType, wMm, hMm } = placed;
        pushPart(scene.near, `port:${portType}`, () => PORT_PARTS[portType], item);
        pushPart(scene.far, `port:${portType}`, () => farPart(portType, wMm, hMm), item);
        if (!port) continue;
        portCentres.set(port.id, { x: item.x, y: p.y, z: p.z, out: p.out, w: wMm, h: hMm });
        rackOfPort.set(port.id, scene);
        const reach = net.endByPort.has(port.id) ? 30 : 3;
        pickPorts.push({
          portId: port.id,
          deviceId: device.id,
          min: { x: item.x - wMm / 2, y: p.y - hMm / 2, z: Math.min(p.z, p.z + p.out * reach) },
          max: { x: item.x + wMm / 2, y: p.y + hMm / 2, z: Math.max(p.z, p.z + p.out * reach) },
        });
      }
    }
    return scene;
  });

  const cables = routeCables(net, racks, net.cables.values()).map((route): DrawnCable => {
    const cable = net.cables.get(route.cableId);
    const kind = cable?.kind ?? 'other';
    const scene = (net.endsByCable.get(route.cableId) ?? [])
      .map((end) => end.portId && rackOfPort.get(end.portId))
      .find((found) => found);
    return {
      cableId: route.cableId,
      rackId: (scene || scenes[0])?.rack.id ?? '',
      color: cable?.color ?? '#8a9099',
      radius: CABLE_RADIUS_MM[kind],
      points: smoothRoute(route.points, 24, 2),
      finePoints: smoothRoute(route.points, 24, 5),
      exit: route.exit,
    };
  });

  for (const end of net.endByPort.values()) {
    const centre = end.portId ? portCentres.get(end.portId) : undefined;
    const port = end.portId ? net.ports.get(end.portId) : undefined;
    const cable = net.cables.get(end.cableId);
    const scene = end.portId ? rackOfPort.get(end.portId) : undefined;
    if (!centre || !port || !cable || !scene) continue;
    const plug = plugFor(cable.kind, port.portType);
    pushPart(scene.near, `plug:${plug}`, () => PLUG_PARTS[plug], {
      ...centre,
      flipped: false,
      color: cable.color,
      cableId: cable.id,
      portId: port.id,
    });
  }

  const heightMm = Math.max(...racks.map((r) => r.heightU * U_MM), U_MM);
  const left = Math.min(...scenes.map((s) => s.x - s.rack.widthMm / 2), -HALF_FRONT_MM);
  const right = Math.max(...scenes.map((s) => s.x + s.rack.widthMm / 2), HALF_FRONT_MM);
  const deepest = Math.max(...racks.map((r) => r.railDistanceMm), 0);
  return {
    racks: scenes,
    cables,
    pickPorts,
    pickBodies,
    portCentres,
    heightMm,
    bounds: { min: { x: left, y: -80, z: -deepest - 100 }, max: { x: right, y: heightMm + 120, z: 100 } },
  };
}
