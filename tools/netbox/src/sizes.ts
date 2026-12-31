import { U_MM } from '@rackplanner/core';

export interface Sizes {
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

/**
 * Some contributors copied the dimensions from the manufacturer into the comments. The order differs, so
 * this only accepts three numbers of which exactly one can be the height and one the width.
 */
export function sizesFrom(comments: string | undefined, uHeight: number): Sizes | null {
  const match =
    /(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm/i.exec(
      comments ?? '',
    );
  const values = match?.slice(1, 4).map(Number) ?? [];
  if (values.length !== 3 || values.some((v) => v < 15 || v > 1500)) return null;
  const take = (fits: (v: number) => boolean) => {
    const found = values.filter(fits);
    if (found.length !== 1) return null;
    values.splice(values.indexOf(found[0] as number), 1);
    return found[0] as number;
  };
  if (uHeight === 0) {
    // Without a height in rack units the lowest number is the height; the order is width, depth, height.
    const [w = 0, d = 0, h = 0] = values;
    return h < w && h < d && w <= 482.6 ? { widthMm: w, depthMm: d, heightMm: h } : null;
  }
  const heightMm = take((v) => v <= uHeight * U_MM + 1 && v > (uHeight - 0.2) * U_MM - 5);
  const widthMm = heightMm === null ? null : take((v) => v >= 425 && v <= 490);
  const depthMm = values[0];
  if (heightMm === null || widthMm === null || depthMm === undefined) return null;
  return { widthMm: widthMm > 450 ? 440 : widthMm, depthMm, heightMm };
}
