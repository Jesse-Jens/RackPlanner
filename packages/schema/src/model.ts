import { z } from 'zod';
import {
  DEPTH_SOURCES,
  DEVICE_CATEGORIES,
  LAYOUT_STATUSES,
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

export const zPortBlock = z.object({
  id: key,
  face: zFace,
  portType: zPortType,
  count: z.number().int().min(1).max(96),
  rows: z.number().int().min(1).max(4),
  /** Ports per visual group, counted over all rows. */
  clusterSize: z.number().int().min(1).optional(),
  clusterGapMm: mm.min(0).max(100).default(0),
  /** Overrides the default centre-to-centre distance of the port part. */
  pitchXMm: positiveMm.optional(),
  pitchYMm: positiveMm.optional(),
  numbering: z.enum(['sequential', 'odd-top', 'even-top']),
  startNumber: z.number().int().min(0).default(1),
  namePattern: z.string().min(1).max(40).default('{n}'),
  function: zPortFunction.optional(),
  /** Set on panels: every port gets a paired port of this type on the opposite face. */
  passthroughTo: zPortType.optional(),
  speedMbps: z.number().int().positive().optional(),
  poeWatts: z.number().positive().optional(),
  alignX: z.enum(['left', 'center', 'right']),
  alignY: z.enum(['top', 'middle', 'bottom']),
  offsetXMm: mm.default(0),
  offsetYMm: mm.default(0),
});

export const zModuleBay = z.object({
  id: key,
  name: z.string().min(1).max(40),
  face: zFace,
  xMm: mm,
  yMm: mm,
  wMm: positiveMm,
  hMm: positiveMm,
});

export const zDeviceModelDefinition = z
  .object({
    schema: z.literal(1),
    vendor: z.string().max(80),
    model: z.string().min(1).max(120),
    category: z.enum(DEVICE_CATEGORIES),
    uHeight: z.number().int().min(0).max(52),
    widthMm: positiveMm.max(482.6),
    depthMm: positiveMm.nullable(),
    depthSource: z.enum(DEPTH_SOURCES),
    backClearanceMm: mm.min(0).max(500).nullable(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    ears: z.boolean(),
    elements: z.array(zElement).default([]),
    blocks: z.array(zPortBlock).default([]),
    moduleBays: z.array(zModuleBay).default([]),
    power: z
      .object({
        inlets: z.array(z.enum(['c14', 'c20'])).default([]),
        maxWatts: z.number().positive().nullable().default(null),
        poeBudgetWatts: z.number().positive().nullable().default(null),
      })
      .default({ inlets: [], maxWatts: null, poeBudgetWatts: null }),
    layoutStatus: z.enum(LAYOUT_STATUSES),
  })
  .superRefine((def, ctx) => {
    if ((def.depthMm === null) !== (def.depthSource === 'unknown')) {
      ctx.addIssue({
        code: 'custom',
        path: ['depthMm'],
        message: 'depthMm must be null exactly when depthSource is "unknown"',
      });
    }
    const ids = [...def.blocks, ...def.moduleBays].map((b) => b.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['blocks'], message: 'block and module bay ids must be unique' });
    }
  });

export type ModelElement = z.infer<typeof zElement>;
export type PortBlock = z.infer<typeof zPortBlock>;
export type PortBlockInput = z.input<typeof zPortBlock>;
export type ModuleBay = z.infer<typeof zModuleBay>;
export type DeviceModelDefinition = z.infer<typeof zDeviceModelDefinition>;
export type DeviceModelInput = z.input<typeof zDeviceModelDefinition>;
