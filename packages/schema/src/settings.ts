import { z } from 'zod';

/** Settings of the whole installation. */
export const zSettings = z.strictObject({
  /** From which share of what a UPS or power strip can supply the checks give a warning. */
  powerWarningPercent: z.number().int().min(10).max(100),
  /** Added to the length of a route before rounding up to a length that can be bought. */
  cableSlackMm: z.number().int().min(0).max(5000),
  /** How long a rack that was checked on site stays "checked". */
  checkIntervalMonths: z.number().int().min(1).max(120),
});
export type Settings = z.output<typeof zSettings>;

export const DEFAULT_SETTINGS: Settings = {
  powerWarningPercent: 80,
  cableSlackMm: 200,
  checkIntervalMonths: 12,
};
