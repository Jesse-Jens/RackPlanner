import { z } from 'zod';
import type { Customer, Drawing } from './entities.ts';
import { zCustomer } from './entities.ts';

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
  lastChangedAt: string | null;
}
export interface CustomerDetails extends Customer, ViewSettings {
  internalNotes: string;
}
export type CreateCustomer = z.input<typeof zCreateCustomer>;
export type UpdateCustomer = z.input<typeof zUpdateCustomer>;
