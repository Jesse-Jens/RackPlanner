import type { CableKind } from '@rackplanner/schema';

/** Jacket colours to choose from. The name goes along everywhere, because colour is never the only sign. */
export const CABLE_COLORS: readonly { hex: string; nl: string; en: string }[] = [
  { hex: '#2f6fd0', nl: 'blauw', en: 'blue' },
  { hex: '#9aa1ab', nl: 'grijs', en: 'grey' },
  { hex: '#e0b020', nl: 'geel', en: 'yellow' },
  { hex: '#2e9a57', nl: 'groen', en: 'green' },
  { hex: '#c93a32', nl: 'rood', en: 'red' },
  { hex: '#dd7a1f', nl: 'oranje', en: 'orange' },
  { hex: '#8250c4', nl: 'paars', en: 'purple' },
  { hex: '#d65a9c', nl: 'roze', en: 'pink' },
  { hex: '#25a9a9', nl: 'aqua', en: 'aqua' },
  { hex: '#24282e', nl: 'zwart', en: 'black' },
  { hex: '#e8eaed', nl: 'wit', en: 'white' },
];

const DEFAULT_COLORS: Partial<Record<CableKind, string>> = {
  dac: '#24282e',
  'dac-breakout': '#24282e',
  'fiber-om3': '#25a9a9',
  'fiber-om4': '#25a9a9',
  'fiber-os2': '#e0b020',
  'power-c13-c14': '#24282e',
  'power-c19-c20': '#24282e',
  'power-schuko-c13': '#24282e',
};
/** The usual colour of a kind of cable, for when nobody chose one. */
export const defaultColor = (kind: CableKind): string => DEFAULT_COLORS[kind] ?? '#9aa1ab';

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** Name of the closest colour in the list. */
export function colorName(hex: string, language: 'nl' | 'en'): string {
  const [r = 0, g = 0, b = 0] = channels(hex);
  const distance = (other: string) => {
    const [x = 0, y = 0, z = 0] = channels(other);
    return (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
  };
  const best = CABLE_COLORS.reduce((a, c) => (distance(c.hex) < distance(a.hex) ? c : a));
  return best[language];
}

/** Whether text on this colour has to be light. */
export function isDark(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255) < 110;
}
