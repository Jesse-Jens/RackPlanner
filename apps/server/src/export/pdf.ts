import { fileURLToPath } from 'node:url';
import type { Cell } from '@rackplanner/text';
import PDFDocument from 'pdfkit';

/** Pages, headings and tables that every PDF is made of. Sizes are in points. */

export type Pdf = PDFKit.PDFDocument;
export const PT_PER_MM = 72 / 25.4;
export const INK = '#14181d';
export const SOFT = '#56616d';
export const LINE = '#cfd5dc';
const MARGIN = 40;
const FOOTER = 26;

const font = (path: string) => fileURLToPath(import.meta.resolve(`@expo-google-fonts/ibm-plex-sans/${path}`));
const REGULAR = font('400Regular/IBMPlexSans_400Regular.ttf');
const BOLD = font('600SemiBold/IBMPlexSans_600SemiBold.ttf');

export function openPdf(title: string, author: string, options: PDFKit.PDFDocumentOptions = {}): Pdf {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    autoFirstPage: false,
    bufferPages: true,
    info: { Title: title, Author: author, Creator: author, Producer: author },
    ...options,
  });
  doc.registerFont('regular', REGULAR).registerFont('bold', BOLD);
  return doc.font('regular');
}

export function toBuffer(doc: Pdf): Promise<Buffer> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    doc.on('data', (part: Buffer) => parts.push(part));
    doc.on('end', () => done(Buffer.concat(parts)));
    doc.on('error', fail);
    doc.end();
  });
}

/** Up to where the contents of a page may go. */
export const bottomOf = (doc: Pdf) => doc.page.height - MARGIN - FOOTER;
export const widthOf = (doc: Pdf) => doc.page.width - 2 * MARGIN;

export function addPage(doc: Pdf, layout: 'portrait' | 'landscape' = 'portrait'): void {
  doc.addPage({ size: 'A4', layout, margin: MARGIN });
}

/** In the corner opposite the title; the text goes on as if it is not there. */
export function placeLogo(doc: Pdf, png: Buffer): void {
  const { x, y } = doc;
  const fit: [number, number] = [150, 42];
  doc.image(png, doc.page.width - MARGIN - fit[0], y, { fit, align: 'right' });
  doc.x = x;
  doc.y = y;
}

/** Starts a new page when less than this is left. */
export function room(doc: Pdf, heightPt: number): void {
  if (doc.y + heightPt > bottomOf(doc))
    addPage(doc, doc.page.layout === 'landscape' ? 'landscape' : 'portrait');
}

export function heading(doc: Pdf, text: string, level: 1 | 2 | 3 = 1): void {
  const size = { 1: 19, 2: 14, 3: 10.5 }[level];
  // A heading at the bottom of a page, apart from what it is about, helps nobody.
  room(doc, Math.max(size * 5, 100));
  doc
    .font('bold')
    .fontSize(size)
    .fillColor(INK)
    .text(text, MARGIN, doc.y + (doc.y > MARGIN ? size * 0.6 : 0), { width: widthOf(doc) })
    .font('regular');
  doc.y += size * 0.35;
}

export function paragraph(doc: Pdf, text: string, { color = SOFT, size = 9.5 } = {}): void {
  doc.font('regular').fontSize(size).fillColor(color);
  room(doc, Math.min(200, doc.heightOfString(text, { width: widthOf(doc) })));
  doc.text(text, MARGIN, doc.y, { width: widthOf(doc) });
  doc.y += 5;
}

/** Said on every page, once all pages are there. */
export function footers(doc: Pdf, left: string, pageOf: (page: number, pages: number) => string): void {
  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    // Text below the bottom margin would start a new page.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - MARGIN - 8;
    doc.font('regular').fontSize(8).fillColor(SOFT);
    doc.text(shorten(doc, left, widthOf(doc) - 100), MARGIN, y, { lineBreak: false });
    const right = pageOf(i + 1, count);
    doc.text(right, doc.page.width - MARGIN - doc.widthOfString(right), y, { lineBreak: false });
  }
}

export function shorten(doc: Pdf, text: string, widthPt: number): string {
  if (doc.widthOfString(text) <= widthPt) return text;
  let end = text.length;
  while (end > 0 && doc.widthOfString(`${text.slice(0, end)}…`) > widthPt) end--;
  return `${text.slice(0, end)}…`;
}

export interface Column {
  title: string;
  /** Part of the width of the table. */
  share: number;
  right?: boolean;
}
/** A colour is drawn as a small square in front of the text; the text always says the same. */
export type PdfCell = Cell | { text: string; color: string } | { box: true };

const PAD = 3.5;
const SWATCH = 8;

/** A table over as many pages as it needs, with its headings on each of them. */
export function table(doc: Pdf, columns: readonly Column[], rows: readonly PdfCell[][], size = 8): void {
  const total = columns.reduce((sum, c) => sum + c.share, 0);
  const full = widthOf(doc);
  let x = MARGIN;
  const places = columns.map((column) => {
    const width = (column.share / total) * full;
    const place = { ...column, x, width };
    x += width;
    return place;
  });
  const textOf = (cell: PdfCell) =>
    cell === null ? '' : typeof cell === 'object' ? ('text' in cell ? cell.text : '') : String(cell);
  const indent = (cell: PdfCell) => (typeof cell === 'object' && cell && 'color' in cell ? SWATCH + 3 : 0);
  const heightOf = (cells: readonly PdfCell[]) =>
    Math.max(
      size * 1.3,
      ...places.map((p, i) => {
        const cell = cells[i] ?? null;
        const text = textOf(cell);
        return text ? doc.heightOfString(text, { width: p.width - 2 * PAD - indent(cell) }) : 0;
      }),
    ) +
    2 * PAD;

  const titles = columns.map((c) => c.title);
  const head = () => {
    doc.font('bold').fontSize(size);
    const height = heightOf(titles);
    const y = doc.y;
    doc.rect(MARGIN, y, full, height).fill('#e8ecf0');
    doc.fillColor(INK);
    for (const p of places) {
      doc.text(p.title, p.x + PAD, y + PAD, { width: p.width - 2 * PAD, align: p.right ? 'right' : 'left' });
    }
    doc.font('regular').fontSize(size);
    doc.y = y + height;
  };

  doc.fontSize(size);
  room(doc, 60);
  head();
  for (const cells of rows) {
    const height = heightOf(cells);
    if (doc.y + height > bottomOf(doc)) {
      addPage(doc, doc.page.layout === 'landscape' ? 'landscape' : 'portrait');
      head();
    }
    const y = doc.y;
    places.forEach((p, i) => {
      const cell = cells[i] ?? null;
      const left = p.x + PAD;
      if (cell !== null && typeof cell === 'object') {
        doc.lineWidth(0.6);
        if ('box' in cell) doc.rect(left, y + PAD, SWATCH, SWATCH).stroke(INK);
        else doc.rect(left, y + PAD + 1, SWATCH, SWATCH - 1).fillAndStroke(cell.color, '#7b8591');
      }
      const text = textOf(cell);
      if (!text) return;
      doc.fillColor(INK).text(text, left + indent(cell), y + PAD, {
        width: p.width - 2 * PAD - indent(cell),
        align: p.right ? 'right' : 'left',
        // A cell that is longer than a page would otherwise run on by itself.
        height: bottomOf(doc) - y - PAD,
        ellipsis: true,
      });
    });
    doc.y = Math.min(y + height, bottomOf(doc));
    doc
      .moveTo(MARGIN, doc.y)
      .lineTo(MARGIN + full, doc.y)
      .lineWidth(0.4)
      .stroke(LINE);
  }
  doc.x = MARGIN;
  doc.y += 8;
}
