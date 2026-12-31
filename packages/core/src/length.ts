import { DEFAULT_SETTINGS } from '@rackplanner/schema';

export const STANDARD_LENGTHS_MM = [250, 500, 1000, 1500, 2000, 3000, 5000, 10_000] as const;
export const DEFAULT_SLACK_MM = DEFAULT_SETTINGS.cableSlackMm;

/** Route length plus slack, rounded up to a length you can buy. Above 10 m this goes in steps of 5 m. */
export function orderLengthMm(routeMm: number, slackMm = DEFAULT_SLACK_MM): number {
  const needed = routeMm + slackMm;
  return STANDARD_LENGTHS_MM.find((l) => l >= needed) ?? Math.ceil(needed / 5000) * 5000;
}
