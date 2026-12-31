import { z } from 'zod';
import type { Customer, Dossier, Drawing } from './entities.ts';
import { zCustomer, zId } from './entities.ts';

/** What the customer view shows. Sensitive details start switched off. */
export const zViewSettings = z.strictObject({
  showIp: z.boolean(),
  showMac: z.boolean(),
  showSerial: z.boolean(),
  showPhotos: z.boolean(),
  showVlans: z.boolean(),
  showPortConfig: z.boolean(),
  showEndpoints: z.boolean(),
  allowPdf: z.boolean(),
});
export type ViewSettings = z.infer<typeof zViewSettings>;

const internalNotes = z.string().max(8000);
export const zCreateCustomer = z.strictObject({
  name: zCustomer.shape.name,
  shortCode: z.string().trim().min(1).max(12),
  internalNotes: internalNotes.default(''),
});
export const zUpdateCustomer = z.strictObject({
  name: zCustomer.shape.name.optional(),
  shortCode: z.string().trim().min(1).max(12).optional(),
  internalNotes: internalNotes.optional(),
  ...zViewSettings.partial().shape,
});

export interface CustomerSummary extends Customer {
  drawings: Drawing[];
  racks: number;
  devices: number;
  /** Racks that nobody has looked at within the period of the settings. */
  racksToCheck: number;
  lastChangedAt: string | null;
  viewPausedAt: string | null;
}
/** When a rack of the current drawing was last checked on site. */
export interface RackCheck {
  id: string;
  name: string;
  room: string;
  lastCheckedAt: string | null;
  lastCheckedBy: string | null;
}
export interface CustomerDetails extends Customer, ViewSettings {
  internalNotes: string;
  /** Since when the customer sees the last released version instead of every change. */
  viewPausedAt: string | null;
  /** All of them, also what is in the archive. The current drawing first. */
  drawings: Drawing[];
  racks: RackCheck[];
}

const drawingName = z.string().trim().min(1).max(120);
export const zCreateDesign = z.strictObject({ name: drawingName });
export const zUpdateDrawing = z.strictObject({
  name: drawingName.optional(),
  /** Only for designs. The archive of the current drawing is filled by carrying out a design. */
  archived: z.boolean().optional(),
  /** Only for designs that are not in the archive: may the customer see it? */
  shared: z.boolean().optional(),
});
export const zPauseView = z.strictObject({ paused: z.boolean() });
/** Which versions the person looked at before deciding, so nothing is replaced unseen. */
export const zCarryOut = z.strictObject({
  designRevision: z.number().int().min(0),
  existingId: zId,
  existingRevision: z.number().int().min(0),
  /** The person saw what changed in the current drawing after the design was made, if anything. */
  changesSeen: z.boolean(),
  /** Cables that are still planned count as connected from now on. */
  connectPlanned: z.boolean(),
});
/** The current drawing, and what that was when the design was made. Null when nothing changed since. */
export interface DesignContext {
  existing: Dossier;
  base: Dossier | null;
}
export type UpdateDrawing = z.infer<typeof zUpdateDrawing>;
export type CarryOut = z.infer<typeof zCarryOut>;
export type CreateCustomer = z.input<typeof zCreateCustomer>;
export type UpdateCustomer = z.input<typeof zUpdateCustomer>;
