import type { CableKind, ModelElement, PortType } from '@rackplanner/schema';

/**
 * 3D parts as plain data, so the renderer, a future exporter and the tests can all use them.
 * Millimetres. Origin: centre of the port on the face plane, y up, z out of the device.
 * All shapes are our own simplifications; no manufacturer drawings were used.
 */
export interface Primitive {
  shape: 'box' | 'cylinder';
  /** Box: width, height, depth. Cylinder (axis along z): front diameter, back diameter, depth. */
  size: [number, number, number];
  at: [number, number, number];
  color: string;
  /** 0 to 1; how much of the colour is replaced by the colour of the cable or status. */
  tint?: number;
  metal?: boolean;
  sides?: number;
  /** Only the front is drawn. For details so thin that their sides are never seen. */
  flat?: boolean;
}

export type Part = readonly Primitive[];

const HOLE = '#0b0d10';
const SHELL = '#b9bec5';
const BLACK = '#1b1e22';
const GOLD = '#c9a24a';
const WHITE = '#e8eaed';

const box = (
  size: Primitive['size'],
  at: Primitive['at'],
  color: string,
  extra: Partial<Primitive> = {},
): Primitive => ({ shape: 'box', size, at, color, ...extra });
const cyl = (
  size: Primitive['size'],
  at: Primitive['at'],
  color: string,
  extra: Partial<Primitive> = {},
): Primitive => ({ shape: 'cylinder', size, at, color, ...extra });

/** Rectangular bezel around a dark opening. */
function socket(w: number, h: number, rim: number, depth: number, color: string, metal = false): Primitive[] {
  const extra = { metal };
  return [
    box([w - rim, h - rim, 0.2], [0, 0, 0.1], HOLE, { flat: true }),
    box([w, rim, depth], [0, (h - rim) / 2, depth / 2], color, extra),
    box([w, rim, depth], [0, -(h - rim) / 2, depth / 2], color, extra),
    box([rim, h - 2 * rim, depth], [-(w - rim) / 2, 0, depth / 2], color, extra),
    box([rim, h - 2 * rim, depth], [(w - rim) / 2, 0, depth / 2], color, extra),
  ];
}

function rj45(shell: string): Part {
  const contacts = Array.from({ length: 8 }, (_, i) =>
    box([0.5, 3.2, 0.3], [-3.57 + i * 1.02, 2.4, 0.35], GOLD, { metal: true, flat: true }),
  );
  return [
    ...socket(13, 12.2, 1.1, 1.4, shell),
    // Shoulders beside the latch notch give the opening its recognisable shape.
    box([3, 2.4, 0.9], [-3.9, -3.8, 0.45], shell),
    box([3, 2.4, 0.9], [3.9, -3.8, 0.45], shell),
    ...contacts,
    box([2.2, 1.2, 0.2], [-4.4, -5.3, 1.5], '#4fae62', { flat: true }),
    box([2.2, 1.2, 0.2], [4.4, -5.3, 1.5], '#c79a3a', { flat: true }),
  ];
}

const cage = (w: number, h = 8.8): Part => [
  ...socket(w, h, 0.7, 1.2, SHELL, true),
  box([w * 0.62, 0.5, 0.3], [0, 1.9, 0.3], '#3a3f46', { metal: true }),
];

const fiberHole = (x: number): Primitive[] => [
  box([4.7, 4.9, 0.2], [x, 0, 1.6], HOLE),
  cyl([1.6, 1.6, 0.4], [x, 0, 1.8], WHITE, { sides: 10 }),
];

const pins = (color: string, scale = 1): Primitive[] => [
  box([1.9 * scale, 6 * scale, 0.6], [-7 * scale, -2, 0.6], color, { metal: true }),
  box([1.9 * scale, 6 * scale, 0.6], [7 * scale, -2, 0.6], color, { metal: true }),
  box([1.9 * scale, 6 * scale, 0.6], [0, 3, 0.6], color, { metal: true }),
];

const inlet = (w: number, h: number, scale: number): Part => [
  ...socket(w, h, 2.2, 1.8, BLACK),
  ...pins('#c4c8ce', scale),
];

const outlet = (w: number, h: number, scale: number): Part => [
  box([w, h, 1.2], [0, 0, 0.6], BLACK),
  box([w - 5, h - 5, 0.8], [0, 0, 1.4], '#2b2f35'),
  box([1.9 * scale, 5.5 * scale, 0.2], [-7 * scale, -1.6, 1.9], HOLE),
  box([1.9 * scale, 5.5 * scale, 0.2], [7 * scale, -1.6, 1.9], HOLE),
  box([1.9 * scale, 5.5 * scale, 0.2], [0, 2.6, 1.9], HOLE),
];

const usbA: Part = [
  ...socket(13.2, 5.8, 0.6, 0.9, SHELL, true),
  box([10.6, 1.6, 0.4], [0, 0.9, 0.3], '#2f6fb3'),
];
const usbC: Part = [
  cyl([3.6, 3.6, 0.8], [-2.8, 0, 0.4], SHELL, { metal: true, sides: 14 }),
  cyl([3.6, 3.6, 0.8], [2.8, 0, 0.4], SHELL, { metal: true, sides: 14 }),
  box([5.6, 3.6, 0.8], [0, 0, 0.4], SHELL, { metal: true }),
  box([6.6, 1.9, 0.2], [0, 0, 0.9], HOLE),
];

export const PORT_PARTS: Record<PortType, Part> = {
  rj45: rj45('#3a3f46'),
  sfp: cage(13.8),
  'sfp+': cage(13.8),
  sfp28: cage(13.8),
  sfp56: cage(13.8),
  'qsfp+': cage(18.6),
  qsfp28: cage(18.6),
  qsfp56: cage(18.6),
  'qsfp-dd': cage(18.6),
  osfp: cage(23, 13.4),
  'lc-duplex': [box([12.8, 9.4, 1.5], [0, 0, 0.75], '#2f8f9d'), ...fiberHole(-3.1), ...fiberHole(3.1)],
  sc: [
    box([9.2, 9.6, 1.5], [0, 0, 0.75], '#2d62a8'),
    box([7, 7.2, 0.2], [0, 0, 1.6], HOLE),
    cyl([2.5, 2.5, 0.4], [0, 0, 1.8], WHITE),
  ],
  st: [
    cyl([9.6, 9.6, 3], [0, 0, 1.5], SHELL, { metal: true, sides: 18 }),
    cyl([6.6, 6.6, 0.2], [0, 0, 3.1], HOLE, { sides: 18 }),
    cyl([2.5, 2.5, 0.6], [0, 0, 3.3], WHITE, { sides: 10 }),
  ],
  idc: [
    box([13, 10, 3], [0, 0, 1.5], WHITE),
    ...['#d9822b', '#3f9c56', '#3b74c4', '#8a5a34'].map((c, i) =>
      box([2.2, 8, 0.6], [-4.35 + i * 2.9, 0, 3.2], c),
    ),
  ],
  'console-rj45': rj45('#4c8fb5'),
  'console-usb': [...socket(8.2, 4.2, 0.6, 0.9, SHELL, true)],
  'usb-a': usbA,
  'usb-c': usbC,
  c13: outlet(28, 21, 1),
  c14: inlet(28, 21, 1),
  c19: outlet(33, 24, 1.15),
  c20: inlet(33, 24, 1.15),
  schuko: [
    cyl([41, 41, 2], [0, 0, 1], '#2a2e34', { sides: 28 }),
    cyl([36, 36, 0.2], [0, 0, 2.1], '#121417', { sides: 28 }),
    cyl([5, 5, 0.2], [-9.5, 0, 2.3], '#000000', { sides: 12 }),
    cyl([5, 5, 0.2], [9.5, 0, 2.3], '#000000', { sides: 12 }),
    box([4, 3, 1], [0, 16, 2.5], '#c4c8ce', { metal: true }),
    box([4, 3, 1], [0, -16, 2.5], '#c4c8ce', { metal: true }),
  ],
  dc: [
    box([12, 12, 1.2], [0, 0, 0.6], BLACK),
    cyl([9, 9, 0.6], [0, 0, 1.4], '#3a3f46', { sides: 20 }),
    cyl([6, 6, 0.2], [0, 0, 1.8], HOLE, { sides: 18 }),
    cyl([2, 2, 0.6], [0, 0, 2], '#c4c8ce', { metal: true, sides: 10 }),
  ],
  'power-other': [
    ...socket(30, 24, 2.2, 1.8, BLACK),
    cyl([4, 4, 0.8], [-7, -2.5, 0.7], '#c4c8ce', { metal: true, sides: 12 }),
    cyl([4, 4, 0.8], [7, -2.5, 0.7], '#c4c8ce', { metal: true, sides: 12 }),
    cyl([4, 4, 0.8], [0, 5, 0.7], '#c4c8ce', { metal: true, sides: 12 }),
  ],
  other: [...socket(13, 12, 1, 1.2, SHELL, true), box([7, 1.2, 0.4], [0, 0, 0.4], '#5b626b')],
};

/** Plate of a keystone jack in a panel opening; the socket itself is the ordinary RJ45 part. */
export const KEYSTONE_PART: Part = [
  box([17.4, 3, 1.1], [0, 8.6, 0.55], '#30353c'),
  box([17.4, 3, 1.1], [0, -8.6, 0.55], '#30353c'),
  box([2, 14.2, 1.1], [-7.7, 0, 0.55], '#30353c'),
  box([2, 14.2, 1.1], [7.7, 0, 0.55], '#30353c'),
  // The latch that holds the jack.
  box([8, 1.4, 1.8], [0, 8.6, 0.9], '#4a5058'),
];

/** What holds a device to the rails: seen from the front, and from behind the rail. */
export const HARDWARE_PARTS = {
  screw: [
    cyl([12, 12, 0.8], [0, 0, 0.4], '#15181c', { sides: 16 }),
    cyl([7.4, 8.4, 2.4], [0, 0, 2], '#aeb4bc', { metal: true, sides: 14 }),
    box([4.4, 1, 0.2], [0, 0, 3.25], '#23272d', { flat: true }),
    box([1, 4.4, 0.2], [0, 0, 3.25], '#23272d', { flat: true }),
  ],
  cageNut: [
    box([8.2, 8.2, 5.4], [0, 0, 2.7], '#b4bac2', { metal: true }),
    box([12.4, 6.4, 0.8], [0, 0, 0.6], '#c9cfd6', { metal: true }),
    box([0.8, 6.4, 6], [-6, 0, 3], '#c9cfd6', { metal: true }),
    box([0.8, 6.4, 6], [6, 0, 3], '#c9cfd6', { metal: true }),
    cyl([5.4, 5.4, 0.4], [0, 0, 5.5], HOLE, { sides: 14 }),
  ],
} satisfies Record<string, Part>;

/** Cover of an empty module bay, or the front of the module that is in it. */
export function bayPart(filled: boolean, w: number, h: number): Part {
  const [face, rim] = filled ? ['#a9afb7', '#6d747d'] : ['#4a5058', '#3a3f46'];
  const knob = Math.min(5, h / 4);
  return [
    box([w, h, 0.5], [0, 0, 0.25], rim),
    box([w - 1.6, h - 1.6, 0.6], [0, 0, 0.4], face, { metal: true }),
    ...(filled
      ? []
      : ([-1, 1] as const).map((side) =>
          cyl([knob, knob, 1.6], [side * (w / 2 - knob), 0, 1], '#8d949d', { metal: true, sides: 14 }),
        )),
  ];
}

/** One flat box per port, for racks that are far away. */
export function farPart(portType: PortType, wMm: number, hMm: number): Part {
  const light = portType === 'idc';
  return [box([wMm * 0.88, hMm * 0.86, 0.8], [0, 0, 0.4], light ? '#cfd3d8' : '#23272d')];
}

export type PlugType =
  'rj45' | 'lc-duplex' | 'sc' | 'st' | 'dac' | 'punch' | 'c13' | 'c14' | 'schuko' | 'usb' | 'dc';

const boot = (y: number, z: number, d1: number, d2: number, len: number): Primitive =>
  cyl([d2, d1, len], [0, y, z + len / 2], '#ffffff', { tint: 1, sides: 10 });

const lcBody = (x: number): Primitive[] => [
  box([4.4, 4.6, 9], [x, 0, 6], '#dfe3e8'),
  box([1.6, 1, 6], [x, 2.8, 6], '#dfe3e8'),
  cyl([2.2, 4, 14], [x, 0, 17.5], '#ffffff', { tint: 1, sides: 10 }),
];

const powerPlug = (w: number, h: number): Part => [
  box([w, h, 16], [0, 0, 8], BLACK),
  cyl([8, 13, 18], [0, 0, 25], BLACK, { sides: 12 }),
];

export const PLUG_PARTS: Record<PlugType, Part> = {
  rj45: [
    box([11, 8.2, 7], [0, 1, 4], '#cdd3da'),
    box([5, 1.2, 9], [0, -4.2, 5], '#cdd3da'),
    box([11.4, 9.4, 9], [0, 0.4, 11.5], '#ffffff', { tint: 1 }),
    boot(0.4, 16, 9, 5.8, 16),
  ],
  'lc-duplex': [...lcBody(-3.1), ...lcBody(3.1), box([10, 2, 3], [0, 0, 9.5], '#c4cad1')],
  sc: [box([8.6, 7, 16], [0, 0, 9], '#2d62a8'), boot(0, 17, 5.4, 2.8, 14)],
  st: [cyl([8.4, 8.4, 9], [0, 0, 7.5], SHELL, { metal: true, sides: 16 }), boot(0, 12, 5.4, 2.8, 14)],
  dac: [
    box([13, 8.2, 18], [0, 0, 9], '#9aa1aa', { metal: true }),
    box([8, 1, 16], [0, 4.8, 22], '#ffffff', { tint: 1 }),
    boot(0, 18, 8, 5.4, 16),
  ],
  /** Fixed cable on a punch-down block: just a cable sheath and a tie. */
  punch: [box([8, 3, 4], [0, 0, 5], '#ffffff', { tint: 0.6 }), boot(0, 6, 6.4, 5.6, 26)],
  c13: powerPlug(25, 17),
  c14: powerPlug(26, 19),
  schuko: [
    cyl([35, 36, 14], [0, 0, 9], BLACK, { sides: 24 }),
    cyl([8, 15, 18], [0, 0, 25], BLACK, { sides: 12 }),
  ],
  dc: [cyl([9, 9, 14], [0, 0, 7], BLACK, { sides: 14 }), cyl([4, 8, 12], [0, 0, 20], BLACK, { sides: 12 })],
  usb: [
    box([12, 4.6, 10], [0, 0, 5], SHELL, { metal: true }),
    box([14, 7, 14], [0, 0, 16], BLACK),
    boot(0, 23, 6, 4.4, 10),
  ],
};

/** The plug that is visible at a port for a given cable. */
export function plugFor(kind: CableKind, portType: PortType): PlugType {
  if (portType === 'idc') return 'punch';
  if (portType === 'schuko') return 'schuko';
  if (portType === 'c13' || portType === 'c19') return 'c14';
  if (portType === 'c14' || portType === 'c20' || portType === 'power-other') return 'c13';
  if (portType === 'dc') return 'dc';
  if (kind === 'dac' || kind === 'dac-breakout') return 'dac';
  if (portType === 'sc' || portType === 'st') return portType;
  if (kind.startsWith('fiber-')) return 'lc-duplex';
  if (portType === 'usb-a' || portType === 'usb-c' || portType === 'console-usb') return 'usb';
  return 'rj45';
}

/** Elements scale with their size, so they are generated instead of stored. */
export function elementPart(kind: ModelElement['kind'], w: number, h: number): Part {
  switch (kind) {
    case 'display':
      return [box([w, h, 0.8], [0, 0, 0.4], '#2a2f36'), box([w - 2, h - 2, 0.2], [0, 0, 0.9], '#123a46')];
    case 'drive-bay':
      return [
        box([w, h, 0.8], [0, 0, 0.4], '#15181c'),
        box([w - 1.6, h - 1.6, 2.2], [0, 0, 1.1], '#3b4149'),
        box([Math.min(w * 0.16, 9), h * 0.6, 0.6], [w * 0.38, 0, 2.5], '#8d949d', { metal: true }),
      ];
    case 'fan': {
      const d = Math.min(w, h);
      return [
        cyl([d, d, 0.6], [0, 0, 0.3], '#15181c', { sides: 28 }),
        cyl([d * 0.84, d * 0.84, 0.2], [0, 0, 0.7], '#2c3138', { sides: 28 }),
        cyl([d * 0.34, d * 0.34, 0.8], [0, 0, 1], '#4a5058', { sides: 20 }),
        box([d * 0.94, 1, 0.6], [0, 0, 1.4], '#8d949d', { metal: true }),
        box([1, d * 0.94, 0.6], [0, 0, 1.4], '#8d949d', { metal: true }),
      ];
    }
    case 'vent': {
      const n = Math.max(1, Math.floor(w / 6));
      const step = w / n;
      return Array.from({ length: n }, (_, i) =>
        box([step * 0.45, h, 0.2], [-w / 2 + step * (i + 0.5), 0, 0.1], '#14171b'),
      );
    }
    case 'brush':
      return [
        box([w, h, 0.4], [0, 0, 0.2], '#0f1114'),
        box([w, h * 0.46, 3], [0, h * 0.25, 1.5], '#24282e'),
        box([w, h * 0.46, 3], [0, -h * 0.25, 1.5], '#24282e'),
      ];
    case 'cable-ring': {
      const t = 4;
      const d = 52;
      return [
        box([w, t, d], [0, h / 2 - t / 2, d / 2], BLACK),
        box([w, t, d], [0, -h / 2 + t / 2, d / 2], BLACK),
        box([w, h, t], [0, 0, d], BLACK),
      ];
    }
    case 'label':
      return [box([w, h, 0.3], [0, 0, 0.15], '#f2f3f5')];
  }
}
