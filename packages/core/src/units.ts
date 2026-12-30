import type { Rack } from '@rackplanner/schema';

export const U_MM = 44.45;
export const RACK_FRONT_MM = 482.6;
export const HALF_FRONT_MM = RACK_FRONT_MM / 2;

/** The number printed on the rail for a stored U, which is always counted from the bottom. */
export function displayU(rack: Pick<Rack, 'heightU' | 'numbering'>, u: number): number {
  return rack.numbering === 'top_down' ? rack.heightU - u + 1 : u;
}
