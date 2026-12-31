import {
  displayU,
  type FindingSeverity,
  type JudgedFinding,
  type PatchGroup,
  patchInstruction,
  racksInOrder,
} from '@rackplanner/core';
import type { Dossier, Face, Rack } from '@rackplanner/schema';
import {
  countOf,
  findingText,
  type Language,
  materialTable,
  NAMES,
  nameOf,
  stepText,
  type Table,
  type TableSource,
  vlanTable,
} from '@rackplanner/text';
import {
  addPage,
  bottomOf,
  type Column,
  footers,
  heading,
  openPdf,
  type Pdf,
  type PdfCell,
  paragraph,
  placeLogo,
  room,
  table,
  toBuffer,
  widthOf,
} from './pdf.ts';
import { drawElevation } from './rack-drawing.ts';

export interface PrintSource extends TableSource {
  appName: string;
  /** PNG, for a white page. */
  logo: Buffer | null;
  /** For a design: the current drawing, to tell what has to be bought. */
  current: Dossier | null;
}

export const dateText = (at: string | Date, language: Language) =>
  new Date(at).toLocaleDateString(language, { dateStyle: 'long' });

/** What it is about and of when, at the top of every document. */
function open(source: PrintSource, title: string, layout: 'portrait' | 'landscape' = 'portrait'): Pdf {
  const { dossier, appName, t, language } = source;
  const { customer, drawing } = dossier;
  const doc = openPdf(`${title} ${customer.name}`, appName);
  addPage(doc, layout);
  if (source.logo) placeLogo(doc, source.logo);
  heading(doc, customer.name);
  heading(doc, title, 2);
  const name = drawing.kind === 'design' ? t('designNamed', { name: drawing.name }) : drawing.name;
  paragraph(doc, `${name}. ${t('updatedOn', { at: dateText(drawing.changedAt, language) })}.`);
  return doc;
}

function close(doc: Pdf, source: PrintSource, title: string): Promise<Buffer> {
  const { dossier, t, language } = source;
  const made = t('madeOn', { date: dateText(new Date(), language) });
  footers(doc, `${dossier.customer.name} · ${title} · ${made}`, (page, pages) =>
    t('pageOf', { page, pages }),
  );
  return toBuffer(doc);
}

/** Gives every column a part of the width; text columns that are left out take none. */
function plain(doc: Pdf, { columns, rows }: Table, shares: readonly number[], size?: number): void {
  const cells = rows.map((row) => row.map((cell): PdfCell => cell));
  const heads = columns.map((title, i): Column => ({ title, share: shares[i] ?? 1 }));
  table(doc, heads, cells, size);
}

const inOrder = (dossier: Dossier): Rack[] => {
  const order = racksInOrder(dossier);
  return dossier.racks.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
};

/** Front and rear of every rack, the patch list, the VLANs, and for a design the materials. */
export function documentationPdf(source: PrintSource): Promise<Buffer> {
  const { net, dossier, t, language, shows, current } = source;
  const title = t('documentation');
  const doc = open(source, title);
  const racks = inOrder(dossier);

  if (racks.length === 0) paragraph(doc, t('emptyView'));
  else {
    const place = (rack: Rack) => {
      const row = dossier.rackRows.find((r) => r.id === rack.rowId);
      const site = dossier.sites.find((s) => s.id === rack.siteId);
      const area = dossier.rooms.find((r) => r.id === row?.roomId);
      return [site?.name ?? '', [area?.name, area?.floor].filter(Boolean).join(', '), row?.name ?? ''];
    };
    const checked = racks.some((r) => r.lastCheckedAt);
    plain(
      doc,
      {
        columns: [
          t('rack'),
          t('site'),
          t('room'),
          t('row'),
          t('height'),
          t('devices'),
          ...(checked ? [t('lastChecked')] : []),
        ],
        rows: racks.map((rack) => [
          rack.name,
          ...place(rack),
          `${rack.heightU}U`,
          net.devicesByRack.get(rack.id)?.length ?? 0,
          ...(checked ? [rack.lastCheckedAt ? dateText(rack.lastCheckedAt, language) : t('never')] : []),
        ]),
      },
      [2, 2.4, 2.4, 1.2, 1, 1.2, 2],
    );
  }
  for (const rack of racks) rackPages(doc, source, rack);

  const groups = patchInstruction(net, dossier);
  if (groups.length > 0) {
    addPage(doc, 'landscape');
    heading(doc, t('patchList'), 2);
    patchTables(doc, source, groups, false);
  }
  if (shows.showVlans && dossier.vlans.length > 0) {
    addPage(doc);
    heading(doc, t('vlans'), 2);
    plain(doc, vlanTable(source), shows.showIp ? [0.8, 2.4, 2, 2.2, 1.3, 1.3] : [0.8, 3, 2.4, 1.4, 1.4], 9);
  }
  if (current) {
    addPage(doc);
    heading(doc, t('materials'), 2);
    paragraph(doc, t('materialsDesignHint'));
    const materials = materialTable(source, current);
    // What stays the same is in the lists above already.
    const rows = materials.rows.filter((row) => row[3] !== 0 || row[4] !== 0);
    if (rows.length === 0) paragraph(doc, t('materialsSame'));
    else plain(doc, { ...materials, rows }, [1.6, 4, 1.8, 1, 1, 1], 9);
  }
  return close(doc, source, title);
}

const SIDES: readonly Face[] = ['front', 'rear'];

function rackPages(doc: Pdf, source: PrintSource, rack: Rack): void {
  const { net, t, language, shows } = source;
  addPage(doc);
  heading(doc, rack.name, 2);
  const gap = 14;
  const width = (widthOf(doc) - gap) / 2;
  const top = doc.y + 14;
  const left = doc.page.margins.left;
  let height = 0;
  SIDES.forEach((side, i) => {
    const x = left + i * (width + gap);
    doc
      .font('bold')
      .fontSize(9)
      .text(t(side), x, top - 13, { lineBreak: false })
      .font('regular');
    const box = { x, y: top, width, height: bottomOf(doc) - top };
    height = Math.max(height, drawElevation(doc, { net, rack, side, box }));
  });
  doc.x = left;
  doc.y = top + height + 14;

  const devices = (net.devicesByRack.get(rack.id) ?? []).toSorted(
    (a, b) => (b.positionU ?? 0) - (a.positionU ?? 0),
  );
  if (devices.length === 0) return;
  heading(doc, t('devices'), 3);
  plain(
    doc,
    {
      columns: [
        t('rackUnit'),
        t('name'),
        t('model'),
        t('mount'),
        ...(shows.showIp ? [t('managementIp')] : []),
        ...(shows.showSerial ? [t('serial')] : []),
      ],
      rows: devices.map((d) => [
        d.positionU === null ? '–' : displayU(rack, d.positionU),
        d.name,
        `${d.model.vendor} ${d.model.model}`.trim(),
        nameOf(NAMES.mount, d.mount, language),
        ...(shows.showIp ? [d.managementIp] : []),
        ...(shows.showSerial ? [d.serial] : []),
      ]),
    },
    [0.6, 2, 3, 1.6, 1.6, 1.6],
  );
}

/** One numbered line per cable, panel by panel. */
function patchTables(doc: Pdf, source: PrintSource, groups: readonly PatchGroup[], withBoxes: boolean): void {
  const { net, dossier, t, shows } = source;
  const showsConfig =
    (shows.showVlans || shows.showPortConfig) &&
    groups.some((g) => g.steps.some((s) => s.configured.length > 0));
  const showsEndpoints = shows.showEndpoints && dossier.endpoints.length > 0;
  const columns: Column[] = [
    ...(withBoxes ? [{ title: '', share: 0.35 }] : []),
    { title: '#', share: 0.6 },
    { title: t('label'), share: 1.1 },
    { title: t('from'), share: 3 },
    { title: t('to'), share: 3 },
    { title: t('kind'), share: 1.2 },
    { title: t('color'), share: 1.1 },
    { title: t('length'), share: 0.9 },
    ...(showsEndpoints ? [{ title: t('endpoint'), share: 1.8 }] : []),
    ...(showsConfig ? [{ title: t('settings'), share: 2.8 }] : []),
  ];
  for (const { device, steps } of groups) {
    const rack = net.racks.get(device?.rackId ?? '');
    heading(doc, device ? `${rack?.name ?? '?'}: ${device.name}` : t('outsideRacks'), 3);
    const rows = steps.map((step): PdfCell[] => {
      const text = stepText(source, step);
      return [
        ...(withBoxes ? [{ box: true } as const] : []),
        step.number,
        step.cable.label,
        text.from,
        text.to,
        text.kind,
        { text: text.color, color: step.cable.color },
        text.length,
        ...(showsEndpoints ? [text.endpoint] : []),
        ...(showsConfig ? [text.config] : []),
      ];
    });
    table(doc, columns, rows, 7.5);
  }
}

/** To take along to the rack: every cable with a box to tick. */
export function patchPdf(source: PrintSource, onlyPlanned: boolean): Promise<Buffer> {
  const { net, dossier, t, language } = source;
  const title = t('patchInstruction');
  const doc = open(source, title, 'landscape');
  const groups = patchInstruction(net, dossier).flatMap((group) => {
    const steps = group.steps.filter((s) => !onlyPlanned || s.cable.status === 'planned');
    return steps.length > 0 ? [{ ...group, steps }] : [];
  });
  const count = groups.reduce((n, g) => n + g.steps.length, 0);
  paragraph(
    doc,
    count === 0 ? t('patchNothing') : t('patchIntroPdf', { n: countOf('cable', count, language) }),
  );
  if (count > 0) patchTables(doc, source, groups, true);
  return close(doc, source, title);
}

const ORDER: readonly FindingSeverity[] = ['error', 'warning', 'attention', 'unverifiable'];
/** Lighter than on the screen would not print; the word in front says the same. */
const SEVERITY_COLOR: Record<FindingSeverity, string> = {
  error: '#a3201a',
  warning: '#8a5200',
  attention: '#215a86',
  unverifiable: '#56616d',
};

export function findingsPdf(source: PrintSource, findings: readonly JudgedFinding[]): Promise<Buffer> {
  const { t, language } = source;
  const title = t('findingsReport');
  const doc = open(source, title);
  paragraph(doc, t('findingsBasis'), { color: '#14181d' });
  const stillOpen = findings.filter((f) => !f.acceptance);
  const count = (severity: FindingSeverity) => stillOpen.filter((f) => f.severity === severity).length;
  table(
    doc,
    [
      { title: t('kind'), share: 3 },
      { title: t('totalCount'), share: 1 },
    ],
    [
      ...ORDER.map((severity) => [nameOf(NAMES.severity, severity, language), count(severity)]),
      [t('statusAccepted'), findings.length - stillOpen.length],
    ],
    9,
  );
  if (findings.length === 0) paragraph(doc, t('findingsNone'));

  const item = (finding: JudgedFinding) => {
    const { title: what, advice } = findingText(finding, t, language);
    const width = widthOf(doc);
    const left = doc.page.margins.left;
    room(doc, 56);
    doc.font('bold').fontSize(8).fillColor(SEVERITY_COLOR[finding.severity]);
    doc.text(nameOf(NAMES.severity, finding.severity, language).toUpperCase(), left, doc.y, { width });
    doc.fontSize(10).fillColor('#14181d').text(what, { width }).font('regular');
    doc.fontSize(9).fillColor('#3b444e').text(advice, { width });
    const { acceptance } = finding;
    if (acceptance) {
      const date = dateText(acceptance.acceptedAt, language);
      const line = t('acceptedLine', { name: acceptance.acceptedBy, date, reason: acceptance.reason });
      doc.fillColor('#14181d').text(line, { width });
    }
    doc.y += 8;
  };
  for (const group of ['security', 'technical'] as const) {
    const list = stillOpen.filter((f) => f.group === group);
    if (list.length === 0) continue;
    heading(doc, t(group === 'security' ? 'groupSecurity' : 'groupTechnical'), 2);
    for (const finding of list.toSorted((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity)))
      item(finding);
  }
  const accepted = findings.filter((f) => f.acceptance);
  if (accepted.length > 0) {
    heading(doc, t('statusAccepted'), 2);
    for (const finding of accepted) item(finding);
  }
  return close(doc, source, title);
}
