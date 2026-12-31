import {
  ASSUMED_DEPTH_MM,
  allElements,
  CABLE_RADIUS_MM,
  type CableRoute,
  cachedLayout,
  type DevicePose,
  devicePose,
  faceHeightMm,
  facePoint,
  HALF_FRONT_MM,
  isVertical,
  type NetworkIndex,
  occupiedU,
  RACK_FRONT_MM,
  routeCables,
  rowOffsets,
  smoothRoute,
  U_MM,
  type Vec3,
} from '@rackplanner/core';
import {
  bayPart,
  elementPart,
  farPart,
  HARDWARE_PARTS,
  KEYSTONE_PART,
  type Part,
  PLUG_PARTS,
  PORT_PARTS,
  plugFor,
} from '@rackplanner/library';
import type { Device, DeviceModelDefinition, Face, Port, Rack } from '@rackplanner/schema';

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
  /** Null when only a device is shown, as in the model builder. */
  rack: Rack | null;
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
  const kit: SolidBox[] = [];
  if (inMountingKit(device)) {
    const height = occupiedU(model) * U_MM - 0.9;
    kit.push({
      ...owner,
      x,
      y: pose.bottomY + height / 2,
      z: pose.frontZ - facing * 1.6,
      w: RACK_FRONT_MM,
      h: height,
      d: 1.6,
      color: '#2b2f35',
      metal: true,
    });
  }
  return [
    ...kit,
    { ...owner, x: cx, y: cy, z: bodyZ, w: pose.widthMm, h: h - 0.6, d: bodyDepth, color: body, metal: true },
    { ...owner, x: cx, y: cy, z: pose.frontZ - facing, w: plate, h, d: 2, color: model.color },
  ];
}

/** A small device between the rails needs a tray; the plate of that makes it as wide as the rack. */
const inMountingKit = (device: Device) =>
  !device.model.ears && (device.mount === 'front' || device.mount === 'rear');

/** Screws in the ears and the nuts behind them, in the outer holes of the rack units used. */
function pushScrews(scene: RackScene, device: Device, pose: DevicePose, railZ: number): void {
  const onRails = device.mount === 'front' || device.mount === 'rear' || device.mount === 'both';
  if (!onRails || !(device.model.ears || inMountingKit(device))) return;
  const top = pose.bottomY + occupiedU(device.model) * U_MM;
  const owner = { deviceId: device.id, flipped: false };
  const { facing } = pose;
  for (const side of [-1, 1]) {
    for (const y of [pose.bottomY + 6.35, top - 6.35]) {
      const at = { ...owner, x: scene.x + side * 232.5, y };
      pushPart(scene.near, 'screw', () => HARDWARE_PARTS.screw, { ...at, z: pose.frontZ, out: facing });
      const behind = -facing as 1 | -1;
      pushPart(scene.near, 'cage-nut', () => HARDWARE_PARTS.cageNut, {
        ...at,
        z: railZ + behind * 2,
        out: behind,
      });
    }
  }
}

function pushPart(groups: Map<string, PartGroup>, key: string, part: () => Part, item: PartInstance): void {
  let group = groups.get(key);
  if (!group) {
    group = { part: part(), items: [] };
    groups.set(key, group);
  }
  group.items.push(item);
}

/** What the ports in a scene are used for; filled while the devices are added. */
interface PortTargets {
  centres: SceneData['portCentres'];
  picks: PickBox[];
  bodies: PickBox[];
}

/** Thickness of the cover of a module bay; its ports sit on top of that. */
const BAY_MM = 0.7;

function pushDevice(
  scene: RackScene,
  device: Device,
  pose: DevicePose,
  ports: readonly Port[],
  targets: PortTargets,
  isConnected: (portId: string) => boolean,
): void {
  const { x } = scene;
  const { model } = device;
  const boxes = deviceBoxes(device, pose, x);
  scene.boxes.push(...boxes);
  for (const b of boxes) {
    targets.bodies.push({
      deviceId: device.id,
      min: { x: b.x - b.w / 2, y: b.y - b.h / 2, z: b.z - b.d / 2 },
      max: { x: b.x + b.w / 2, y: b.y + b.h / 2, z: b.z + b.d / 2 },
    });
  }
  for (const face of ['front', 'rear'] as const) {
    scene.labels.push({ deviceId: device.id, name: device.name, face, pose, model });
  }
  const place = (area: { face: Face; xMm: number; yMm: number; wMm: number; hMm: number }) => {
    const p = facePoint(pose, area.face, area.xMm + area.wMm / 2, area.yMm + area.hMm / 2);
    return { ...p, x: p.x + x, flipped: false, deviceId: device.id };
  };
  const bayFaces = new Map<string, Face>();
  for (const bay of model.moduleBays) {
    const filled = Boolean(bay.module);
    bayFaces.set(bay.id, bay.face);
    const key = `bay:${filled}:${bay.wMm}x${bay.hMm}`;
    for (const level of [scene.near, scene.far]) {
      pushPart(level, key, () => bayPart(filled, bay.wMm, bay.hMm), place(bay));
    }
  }
  for (const element of allElements(model)) {
    const { kind, wMm, hMm } = element;
    const key = `element:${kind}:${wMm}x${hMm}`;
    const levels = kind === 'cable-ring' || kind === 'drive-bay' ? [scene.near, scene.far] : [scene.near];
    for (const level of levels) pushPart(level, key, () => elementPart(kind, wMm, hMm), place(element));
  }
  const byKey = new Map(ports.map((p) => [p.modelKey, p]));
  for (const placed of cachedLayout(model).ports) {
    const port = byKey.get(placed.key);
    const p = facePoint(pose, placed.face, placed.xMm, placed.yMm);
    const raised = placed.bayId !== null && bayFaces.get(placed.bayId) === placed.face ? BAY_MM : 0;
    const item: PartInstance = {
      ...p,
      x: p.x + x,
      z: p.z + p.out * raised,
      flipped: placed.flipped,
      deviceId: device.id,
      ...(port && { portId: port.id }),
    };
    const { portType, wMm, hMm } = placed;
    pushPart(scene.near, `port:${portType}`, () => PORT_PARTS[portType], item);
    pushPart(scene.far, `port:${portType}`, () => farPart(portType, wMm, hMm), item);
    if (placed.keystone) pushPart(scene.near, 'keystone', () => KEYSTONE_PART, { ...item, flipped: false });
    if (!port) continue;
    targets.centres.set(port.id, { x: item.x, y: p.y, z: item.z, out: p.out, w: wMm, h: hMm });
    const reach = isConnected(port.id) ? 30 : 3;
    targets.picks.push({
      portId: port.id,
      deviceId: device.id,
      min: { x: item.x - wMm / 2, y: p.y - hMm / 2, z: Math.min(p.z, p.z + p.out * reach) },
      max: { x: item.x + wMm / 2, y: p.y + hMm / 2, z: Math.max(p.z, p.z + p.out * reach) },
    });
  }
}

/** Collects everything visible in one row of racks. */
export function buildScene(net: NetworkIndex, racks: readonly Rack[]): SceneData {
  const offsets = rowOffsets(racks);
  const portCentres: SceneData['portCentres'] = new Map();
  const pickPorts: PickBox[] = [];
  const pickBodies: PickBox[] = [];
  const targets = { centres: portCentres, picks: pickPorts, bodies: pickBodies };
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
      const ports = net.portsByOwner.get(device.id) ?? [];
      pushDevice(scene, device, pose, ports, targets, (portId) => net.endByPort.has(portId));
      pushScrews(scene, device, pose, pose.facing === 1 ? 0 : -rack.railDistanceMm);
      for (const port of ports) if (portCentres.has(port.id)) rackOfPort.set(port.id, scene);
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
      rackId: (scene || scenes[0])?.rack?.id ?? '',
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
  const left = Math.min(...racks.map((r) => (offsets.get(r.id) ?? 0) - r.widthMm / 2), -HALF_FRONT_MM);
  const right = Math.max(...racks.map((r) => (offsets.get(r.id) ?? 0) + r.widthMm / 2), HALF_FRONT_MM);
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

/** One device without a rack around it, for the model builder and the library. */
export function buildModelScene(model: DeviceModelDefinition): SceneData {
  const base = { customerId: '', drawingId: '', originId: null, rackId: '', modelId: null, name: '' };
  const none = { shelfDeviceId: null, xMm: null, mac: null, serial: null, externalId: null };
  const device: Device = {
    ...base,
    ...none,
    id: 'model',
    managementIp: null,
    measuredWatts: null,
    notes: '',
    mount: 'shelf',
    positionU: 1,
    model,
  };
  const heightMm = faceHeightMm(model);
  const depthMm = model.depthMm ?? (isVertical(model) ? 60 : ASSUMED_DEPTH_MM);
  const pose: DevicePose = {
    facing: 1,
    centerX: 0,
    bottomY: 0,
    heightMm,
    widthMm: model.widthMm,
    depthMm,
    depthKnown: model.depthMm !== null,
    frontZ: 0,
    rearZ: -depthMm,
    upright: isVertical(model),
  };
  const scene: RackScene = { rack: null, x: 0, boxes: [], near: new Map(), far: new Map(), labels: [] };
  const targets: PortTargets = { centres: new Map(), picks: [], bodies: [] };
  pushDevice(scene, device, pose, [], targets, () => false);
  const half = (model.ears ? RACK_FRONT_MM : model.widthMm) / 2;
  return {
    racks: [scene],
    cables: [],
    pickPorts: [],
    pickBodies: targets.bodies,
    portCentres: targets.centres,
    heightMm,
    bounds: { min: { x: -half, y: 0, z: -depthMm }, max: { x: half, y: heightMm, z: 0 } },
  };
}

/** The same scene with some devices and cables in another colour. Their ports keep their own. */
export function tintScene(
  data: SceneData,
  tints: { devices: ReadonlyMap<string, string>; cables: ReadonlyMap<string, string> },
): SceneData {
  const body = (box: SolidBox): SolidBox => {
    const color = tints.devices.get(box.deviceId ?? '');
    return color ? { ...box, color: box.metal ? shade(color, 0.82) : color } : box;
  };
  const plugs = (groups: Map<string, PartGroup>) =>
    new Map(
      [...groups].map(([key, { part, items }]) => {
        const tinted = items.map((item) => {
          const color = tints.cables.get(item.cableId ?? '');
          return color ? { ...item, color } : item;
        });
        return [key, { part, items: tinted }];
      }),
    );
  return {
    ...data,
    racks: data.racks.map((r) => ({
      ...r,
      boxes: r.boxes.map(body),
      near: plugs(r.near),
      // The text on a device is black or white, depending on what is behind it.
      labels: r.labels.map((label) => {
        const color = tints.devices.get(label.deviceId);
        return color ? { ...label, model: { ...label.model, color } } : label;
      }),
    })),
    cables: data.cables.map((c) => ({ ...c, color: tints.cables.get(c.cableId) ?? c.color })),
  };
}
