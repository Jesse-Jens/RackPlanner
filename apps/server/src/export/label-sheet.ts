import type { Label } from '@rackplanner/core';
import { A4, type LabelSheet } from '@rackplanner/schema';
import { encode } from 'uqr';
import { openPdf, type Pdf, PT_PER_MM, shorten, toBuffer } from './pdf.ts';

const PADDING_MM = 1.6;

/** Prints labels on sheets of A4. A label of a rack gets a QR code that leads to it. */
export function labelsPdf(options: {
  title: string;
  appName: string;
  labels: readonly Label[];
  sheet: LabelSheet;
  skip: number;
  outlines: boolean;
  urlOf: (rackId: string) => string;
}): Promise<Buffer> {
  const { title, appName, labels, sheet, skip, outlines, urlOf } = options;
  const { columns, rows, widthMm, heightMm, leftMm, topMm, gapXMm, gapYMm } = sheet;
  const perPage = columns * rows;
  const doc = openPdf(title, appName, { margin: 0 });
  // Everything below is in millimetres; a new page starts in points again.
  const newPage = () => {
    doc.addPage({ size: [A4.widthMm * PT_PER_MM, A4.heightMm * PT_PER_MM], margin: 0 }).scale(PT_PER_MM);
    if (!outlines) return;
    for (let i = 0; i < perPage; i++) {
      const [x, y] = placeOf(i);
      doc.rect(x, y, widthMm, heightMm).lineWidth(0.15).stroke('#8b95a1');
    }
  };
  const placeOf = (i: number): [number, number] => [
    leftMm + (i % columns) * (widthMm + gapXMm),
    topMm + Math.floor(i / columns) * (heightMm + gapYMm),
  ];
  const first = skip % perPage;
  newPage();
  labels.forEach((label, i) => {
    const at = first + i;
    if (i > 0 && at % perPage === 0) newPage();
    const [x, y] = placeOf(at % perPage);
    doc.save().rect(x, y, widthMm, heightMm).clip().translate(x, y);
    drawLabel(doc, label, widthMm, heightMm, urlOf);
    doc.restore();
  });
  return toBuffer(doc);
}

function drawLabel(
  doc: Pdf,
  { lines, rackId }: Label,
  widthMm: number,
  heightMm: number,
  urlOf: (rackId: string) => string,
): void {
  let left = PADDING_MM;
  if (rackId) {
    const size = Math.min(heightMm, widthMm / 2) - 2 * PADDING_MM;
    drawQr(doc, urlOf(rackId), left, (heightMm - size) / 2, size);
    left += size + 2;
  }
  const room = widthMm - left - PADDING_MM;
  // The first line counts for one and a half of the others.
  const line = Math.min((heightMm - 2 * PADDING_MM) / ((lines.length + 0.5) * 1.25), 3.6);
  const sizes = lines.map((text, i) => {
    doc.font(i === 0 ? 'bold' : 'regular').fontSize(1);
    const wanted = i === 0 ? line * 1.5 : line;
    // Rather a little smaller than cut off, but not too small to read.
    return Math.max(Math.min(wanted, room / doc.widthOfString(text || ' ')), 1.4);
  });
  let y = (heightMm - sizes.reduce((sum, size) => sum + size * 1.25, 0)) / 2;
  lines.forEach((text, i) => {
    const size = sizes[i] ?? line;
    doc
      .font(i === 0 ? 'bold' : 'regular')
      .fontSize(size)
      .fillColor('#000000');
    doc.text(shorten(doc, text, room + 0.01), left, y, { lineBreak: false });
    y += size * 1.25;
  });
}

export function drawQr(doc: Pdf, text: string, x: number, y: number, size: number): void {
  const { data, size: cells } = encode(text, { ecc: 'M', border: 0 });
  const cell = size / cells;
  data.forEach((row, i) => {
    row.forEach((dark, j) => {
      // A hair larger, so no white lines appear between the squares.
      if (dark) doc.rect(x + j * cell, y + i * cell, cell * 1.02, cell * 1.02);
    });
  });
  doc.fill('#000000');
}
