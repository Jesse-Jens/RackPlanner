import { z } from 'zod';
import { zId } from './entities.ts';

/** What can be asked for when a drawing leaves the application as a file. */

export const EXPORT_LANGUAGES = ['nl', 'en'] as const;
export const zExportQuery = z.strictObject({
  language: z.enum(EXPORT_LANGUAGES).default('nl'),
  /** Only cables that still have to be connected. For the patch instruction. */
  planned: z.stringbool().default(false),
});

/**
 * How a port is written on a label: with a pattern of one's own, or in the form of TIA-606 as the
 * specification gives it, `1A.AD02-40:02`: code of the room, rack, rack unit and port.
 */
export const zLabelFormat = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pattern'), pattern: z.string().trim().min(1).max(120) }),
  z.strictObject({ kind: z.literal('tia606') }),
]);
export type LabelFormat = z.infer<typeof zLabelFormat>;

export const LABEL_SUBJECTS = ['cables', 'ports', 'devices', 'racks'] as const;
export type LabelSubject = (typeof LABEL_SUBJECTS)[number];

export const A4 = { widthMm: 210, heightMm: 297 } as const;
const mm = z.number().min(0).max(A4.heightMm);
/** Places of the labels on a sheet of A4. */
export const zLabelSheet = z
  .strictObject({
    columns: z.number().int().min(1).max(20),
    rows: z.number().int().min(1).max(60),
    widthMm: mm.min(10),
    heightMm: mm.min(5),
    leftMm: mm,
    topMm: mm,
    gapXMm: mm,
    gapYMm: mm,
  })
  .refine(sheetFits);
export type LabelSheet = z.infer<typeof zLabelSheet>;

export function sheetFits(s: Record<'columns' | 'rows' | `${string}Mm`, number>): boolean {
  const span = (n: number, size = 0, gap = 0) => n * size + (n - 1) * gap;
  // Half a millimetre over the edge is rounding, not a mistake.
  return (
    (s.leftMm ?? 0) + span(s.columns, s.widthMm, s.gapXMm) <= A4.widthMm + 0.5 &&
    (s.topMm ?? 0) + span(s.rows, s.heightMm, s.gapYMm) <= A4.heightMm + 0.5
  );
}

export const zLabelRequest = z.strictObject({
  language: z.enum(EXPORT_LANGUAGES),
  subject: z.enum(LABEL_SUBJECTS),
  format: zLabelFormat,
  /** Null: the whole drawing. */
  rackId: zId.nullable(),
  /** Only cables that still have to be connected, and what they are plugged into. */
  onlyPlanned: z.boolean(),
  sheet: zLabelSheet,
  /** Labels that are gone already from the first sheet. */
  skip: z.number().int().min(0).max(1200),
  /** Draws the edges, to try the sheet on plain paper first. */
  outlines: z.boolean(),
  /** Which entrance the QR code of a rack leads to. */
  opensFor: z.enum(['staff', 'customer']),
});
export type LabelRequest = z.infer<typeof zLabelRequest>;
