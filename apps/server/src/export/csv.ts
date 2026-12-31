import type { Cell, Language, Table } from '@rackplanner/text';

/** Spreadsheets carry out a cell that starts with one of these. */
const FORMULA = /^[=+\-@\t\r]/;

function cellText(cell: Cell, language: Language): string {
  if (cell === null) return '';
  // Numbers of our own are safe, also a negative one, and have to stay numbers.
  if (typeof cell === 'number') return language === 'nl' ? String(cell).replace('.', ',') : String(cell);
  return FORMULA.test(cell) ? `'${cell}` : cell;
}

/** For a spreadsheet in the language of the reader: Dutch ones expect a semicolon and a decimal comma. */
export function toCsv({ columns, rows }: Table, language: Language): string {
  const separator = language === 'nl' ? ';' : ',';
  const line = (cells: readonly Cell[]) =>
    cells
      .map((cell) => {
        const text = cellText(cell, language);
        return /["\r\n,;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
      })
      .join(separator);
  // The mark at the start tells a spreadsheet that this is UTF-8.
  return `\uFEFF${[columns, ...rows].map(line).join('\r\n')}\r\n`;
}
