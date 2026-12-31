import { z } from 'zod';
import { zId } from './entities.ts';
import { FACES } from './enums.ts';

/** What a browser may send. The server looks at the contents itself and stores them as a new JPEG. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
export const PHOTO_SIZES = ['small', 'large'] as const;
export type PhotoSize = (typeof PHOTO_SIZES)[number];

/** A photo belongs to a real rack, so it is the same in the current drawing and in every design. */
export const zPhoto = z.object({
  id: zId,
  /** The rack, by the id of the first record it goes back to. */
  rackId: zId,
  side: z.enum(FACES),
  takenAt: z.string(),
  addedBy: z.string(),
  /** Since when the customer may see it, apart from the setting for all photos. Null: not. */
  shownAt: z.string().nullable(),
});
export type Photo = z.infer<typeof zPhoto>;
export const zUpdatePhoto = z.strictObject({ side: z.enum(FACES).optional(), shown: z.boolean().optional() });
