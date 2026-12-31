import { z } from 'zod';
import {
  DEPTH_SOURCES,
  DEVICE_CATEGORIES,
  LAYOUT_STATUSES,
  MODULE_KINDS,
  zFace,
  zPortFunction,
  zPortType,
} from './enums.ts';

const mm = z.number().finite();
const positiveMm = mm.positive().max(3000);
const key = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9][a-z0-9-]*$/);

/**
 * Face coordinates: millimetres from the top-left corner of the chassis,
 * seen while looking straight at that face. Rack ears are outside this area.
 */
export const zElement = z.object({
  kind: z.enum(['display', 'vent', 'drive-bay', 'fan', 'brush', 'cable-ring', 'label']),
  face: zFace,
  xMm: mm,
  yMm: mm,
  wMm: positiveMm,
  hMm: positiveMm,
});

export const zPortBlock = z
  .object({
    id: key,
    face: zFace,
    portType: zPortType,
    count: z.number().int().min(1).max(96),
    /** Vertical power strips have all outlets below each other. */
    rows: z.number().int().min(1).max(48),
    /** Ports per visual group, counted over all rows. */
    clusterSize: z.number().int().min(1).optional(),
    clusterGapMm: mm.min(0).max(100).default(0),
    /** Overrides the default centre-to-centre distance of the port part. */
    pitchXMm: positiveMm.optional(),
    pitchYMm: positiveMm.optional(),
    numbering: z.enum(['sequential', 'odd-top', 'even-top']),
    startNumber: z.number().int().min(0).default(1),
    /** {n} is the number of the port, {bay} the place of the module it is on. */
    namePattern: z.string().min(1).max(60).default('{n}'),
    /** A name per port, for devices that do not simply count. Replaces the pattern. */
    names: z.array(z.string().trim().min(1).max(60)).max(96).optional(),
    function: zPortFunction.optional(),
    /** Set on panels: every port gets a paired port of this type on the opposite face. */
    passthroughTo: zPortType.optional(),
    speedMbps: z.number().int().positive().optional(),
    poeWatts: z.number().positive().optional(),
    /** Draws every port as a separate jack in a panel opening. */
    housing: z.literal('keystone').optional(),
    alignX: z.enum(['left', 'center', 'right']),
    alignY: z.enum(['top', 'middle', 'bottom']),
    offsetXMm: mm.default(0),
    offsetYMm: mm.default(0),
  })
  .superRefine((block, ctx) => {
    if (block.names && block.names.length !== block.count) {
      ctx.addIssue({ code: 'custom', path: ['names'], message: 'there must be as many names as ports' });
    }
  });

const uniqueIds = (items: readonly { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;

/** Something that slides into a module bay. Its blocks are placed relative to the bay. */
export const zModuleDefinition = z
  .object({
    schema: z.literal(1),
    vendor: z.string().max(80),
    model: z.string().min(1).max(120),
    partNumber: z.string().max(80).optional(),
    kind: z.enum(MODULE_KINDS),
    elements: z.array(zElement).max(40).default([]),
    blocks: z.array(zPortBlock).max(20).default([]),
    /** What a power supply can deliver at most, or what a card uses at most. */
    maxWatts: z.number().positive().nullable().default(null),
  })
  .refine((def) => uniqueIds(def.blocks), { path: ['blocks'], message: 'block ids must be unique' });

export const zModuleBay = z.object({
  id: key,
  name: z.string().min(1).max(60),
  kind: z.enum(MODULE_KINDS).optional(),
  /** How the bay is numbered on the device; used in port names. The name of the bay when missing. */
  position: z.string().max(20).optional(),
  face: zFace,
  xMm: mm,
  yMm: mm,
  wMm: positiveMm,
  hMm: positiveMm,
  /** Only set on a device in a rack: a copy of the module that is installed. */
  module: zModuleDefinition.nullable().optional(),
});

/** Without the rules that hold between fields, so parts of it can be reused. */
export const zDeviceModelFields = z.object({
  schema: z.literal(1),
  vendor: z.string().max(80),
  model: z.string().min(1).max(120),
  /** Order code of the manufacturer, when it differs from the name. */
  partNumber: z.string().max(80).optional(),
  category: z.enum(DEVICE_CATEGORIES),
  /** 0 for whatever does not take up rack units by itself: desktop devices and vertical power strips. */
  uHeight: z.number().int().min(0).max(52),
  /** Height of something without rack units. */
  heightMm: positiveMm.optional(),
  widthMm: positiveMm.max(482.6),
  /** Sizes that only serve the drawing, because the real ones are not known. */
  approximateSizes: z
    .array(z.enum(['width', 'height']))
    .max(2)
    .optional(),
  depthMm: positiveMm.nullable(),
  depthSource: z.enum(DEPTH_SOURCES),
  backClearanceMm: mm.min(0).max(500).nullable(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  ears: z.boolean(),
  elements: z.array(zElement).max(200).default([]),
  blocks: z.array(zPortBlock).max(60).default([]),
  moduleBays: z.array(zModuleBay).max(40).default([]),
  power: z
    .object({
      inlets: z
        .array(z.enum(['c14', 'c20', 'dc', 'power-other']))
        .max(8)
        .default([]),
      maxWatts: z.number().positive().nullable().default(null),
      poeBudgetWatts: z.number().positive().nullable().default(null),
    })
    .default({ inlets: [], maxWatts: null, poeBudgetWatts: null }),
  layoutStatus: z.enum(LAYOUT_STATUSES),
});

export const zDeviceModelDefinition = zDeviceModelFields.superRefine((def, ctx) => {
  if ((def.depthMm === null) !== (def.depthSource === 'unknown')) {
    ctx.addIssue({
      code: 'custom',
      path: ['depthMm'],
      message: 'depthMm must be null exactly when depthSource is "unknown"',
    });
  }
  if ((def.uHeight === 0) !== (def.heightMm !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['heightMm'],
      message: 'heightMm is for models without rack units, and required there',
    });
  }
  if (!uniqueIds([...def.blocks, ...def.moduleBays])) {
    ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'block and module bay ids must be unique' });
  }
});

export type ModelElement = z.infer<typeof zElement>;
export type PortBlock = z.infer<typeof zPortBlock>;
export type PortBlockInput = z.input<typeof zPortBlock>;
export type ModuleBay = z.infer<typeof zModuleBay>;
export type ModuleDefinition = z.infer<typeof zModuleDefinition>;
export type ModuleInput = z.input<typeof zModuleDefinition>;
export type DeviceModelDefinition = z.infer<typeof zDeviceModelDefinition>;
export type DeviceModelInput = z.input<typeof zDeviceModelDefinition>;
