import { z } from 'zod';

/** Contrast between white and a colour, from 1 to 21, as defined by WCAG. */
export function contrastWithWhite(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** Buttons and links: white text on it, and it as text on white. */
export const ACCENT_CONTRAST = 4.5;
/** The bar at the top also has softer text. */
export const BAR_CONTRAST = 7;
const zDarkColor = (least: number) =>
  z
    .string()
    .regex(/^#[0-9a-f]{6}$/)
    .refine((hex) => contrastWithWhite(hex) >= least)
    .nullable();

/** Settings of the whole installation. */
export const zSettings = z.strictObject({
  /** Empty: the name from the configuration of the server. */
  appName: z.string().trim().max(60),
  /** Null: the colours of the application itself. */
  accentColor: zDarkColor(ACCENT_CONTRAST),
  barColor: zDarkColor(BAR_CONTRAST),
  /** The logo is made for a white background, so it gets one in the dark bar. */
  logoOnWhite: z.boolean(),
  /** From which share of what a UPS or power strip can supply the checks give a warning. */
  powerWarningPercent: z.number().int().min(10).max(100),
  /** Added to the length of a route before rounding up to a length that can be bought. */
  cableSlackMm: z.number().int().min(0).max(5000),
  /** How long a rack that was checked on site stays "checked". */
  checkIntervalMonths: z.number().int().min(1).max(120),
  /** How long a backup stays, and so how long a deleted customer can still be found in one. */
  backupKeepDays: z.number().int().min(1).max(3650),
});
export type Settings = z.output<typeof zSettings>;

export const DEFAULT_SETTINGS: Settings = {
  appName: '',
  accentColor: null,
  barColor: null,
  logoOnWhite: true,
  powerWarningPercent: 80,
  cableSlackMm: 200,
  checkIntervalMonths: 12,
  backupKeepDays: 30,
};

export const LOGO_MAX_BYTES = 5_000_000;

/** What everybody gets to see before signing in too. */
export interface Brand extends Pick<Settings, 'accentColor' | 'barColor'> {
  /** The hash changes with the picture, so browsers may keep it. */
  logo: { hash: string; width: number; height: number; onWhite: boolean } | null;
}
