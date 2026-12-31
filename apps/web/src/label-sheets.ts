import { DEFAULT_PATTERN } from '@rackplanner/core';
import { type LabelFormat, type LabelSheet, zLabelFormat, zLabelSheet } from '@rackplanner/schema';

/**
 * Sheets by the number that is printed on the pack, which other makers use too. The number and size of
 * the labels come from the maker. The margins do not: they follow from the distances that others
 * publish for the same sheet and from labels that sit in the middle of the paper. That is why every
 * number can be changed and the screen asks for a trial print.
 */
export const LABEL_SHEETS: Record<string, LabelSheet> = {
  L7160: {
    ...{ columns: 3, rows: 7, widthMm: 63.5, heightMm: 38.1 },
    ...{ leftMm: 7.25, topMm: 15.15, gapXMm: 2.5, gapYMm: 0 },
  },
  L7651: {
    ...{ columns: 5, rows: 13, widthMm: 38.1, heightMm: 21.2 },
    ...{ leftMm: 4.75, topMm: 10.7, gapXMm: 2.5, gapYMm: 0 },
  },
  L4736: {
    ...{ columns: 4, rows: 12, widthMm: 45.7, heightMm: 21.2 },
    ...{ leftMm: 9.85, topMm: 21.3, gapXMm: 2.5, gapYMm: 0 },
  },
};
const [FIRST] = Object.values(LABEL_SHEETS) as [LabelSheet];

export const sheetName = (sheet: object) =>
  Object.keys(LABEL_SHEETS).find((name) => JSON.stringify(LABEL_SHEETS[name]) === JSON.stringify(sheet)) ??
  'own';

const KEY = 'rackplanner.labels';
export interface LabelPrefs {
  format: LabelFormat;
  /** Also kept while the other notation is chosen. */
  pattern: string;
  sheet: LabelSheet;
}

/** The kind of sheet somebody has in the van does not change from customer to customer. */
export function loadLabelPrefs(): LabelPrefs {
  let stored: Partial<Record<keyof LabelPrefs, unknown>> | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    // Not readable: start with the standard values.
  }
  return {
    format: zLabelFormat.safeParse(stored?.format).data ?? { kind: 'tia606' },
    pattern: typeof stored?.pattern === 'string' ? stored.pattern : DEFAULT_PATTERN,
    sheet: zLabelSheet.safeParse(stored?.sheet).data ?? FIRST,
  };
}

export function saveLabelPrefs(prefs: LabelPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private browsing: only for this time.
  }
}
