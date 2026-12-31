import {
  allElements,
  cachedLayout,
  displayU,
  elevationOf,
  faceHeightMm,
  HALF_FRONT_MM,
  isDark,
  labelSpot,
  type NetworkIndex,
  occupiedU,
  type PlacedPort,
  RACK_FRONT_MM,
  type SeenDevice,
  U_MM,
} from '@rackplanner/core';
import type { Device, Face, ModelElement, ModuleBay, Rack } from '@rackplanner/schema';
import { INK, type Pdf, SOFT, shorten } from './pdf.ts';

/** One side of a rack for on paper: the same shapes as on the screen, with a light cabinet. */

const NUMBERS_MM = 36;
const NAMES_MM = 176;
const NAME_MM = 18;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The height a side needs when it may be this wide and this high. */
export function drawElevation(
  doc: Pdf,
  { net, rack, side, box }: { net: NetworkIndex; rack: Rack; side: Face; box: Box },
): number {
  const { devices, halfFrameMm: frame } = elevationOf(rack, net.devicesByRack.get(rack.id) ?? [], side);
  const inside = rack.heightU * U_MM;
  const [width, height] = [NUMBERS_MM + 2 * frame + NAMES_MM, inside + 12];
  const scale = Math.min(box.width / width, box.height / height);
  doc
    .save()
    .translate(box.x, box.y)
    .scale(scale)
    .translate(NUMBERS_MM + frame, 6);

  doc
    .lineWidth(1.6)
    .roundedRect(-frame, -6, 2 * frame, height, 3)
    .fillAndStroke('#e3e7eb', '#8b95a1');
  doc.rect(-225, 0, 450, inside).fill('#ffffff');
  for (let u = 1; u <= rack.heightU; u++) {
    const y = (rack.heightU - u) * U_MM;
    doc
      .moveTo(-HALF_FRONT_MM, y + U_MM)
      .lineTo(HALF_FRONT_MM, y + U_MM)
      .lineWidth(0.8)
      .stroke('#d6dbe1');
    centred(doc, String(displayU(rack, u)), -frame - 8, y + U_MM / 2, 16, SOFT, 'right');
  }
  for (const seen of devices) {
    doc.save().translate(seen.leftMm, seen.topMm);
    if (!seen.here) doc.opacity(0.4);
    drawFace(doc, net, seen);
    doc.restore();
  }
  for (const { device, named, here, topMm, pose } of devices) {
    if (!named) continue;
    doc.fontSize(NAME_MM);
    const name = shorten(doc, device.name, NAMES_MM - 12);
    centred(doc, name, frame + 9, topMm + pose.heightMm / 2, NAME_MM, here ? INK : '#7b8591', 'left');
  }
  doc.restore();
  return height * scale;
}

function centred(
  doc: Pdf,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: 'left' | 'center' | 'right',
): void {
  doc.fontSize(size);
  const width = align === 'left' ? 0 : doc.widthOfString(text);
  // Halfway between the top of the capitals and the line they stand on.
  doc.fillColor(color).text(text, x - (align === 'center' ? width / 2 : width), y - size * 0.68, {
    lineBreak: false,
  });
}

function drawFace(doc: Pdf, net: NetworkIndex, { device, face }: SeenDevice): void {
  const { model } = device;
  const height = faceHeightMm(model);
  const ear = (RACK_FRONT_MM - model.widthMm) / 2;
  const plate = face === 'front' && model.ears;
  const screws = (h: number, top: number) => {
    for (const x of [-ear / 2, model.widthMm + ear / 2]) {
      for (const y of [top + 7, top + h - 7]) doc.circle(x, y, 2.4).fill('#4a535e');
    }
  };
  doc.lineWidth(0.8);
  if (face === 'front' && isKit(device)) {
    const kit = occupiedU(model) * U_MM;
    doc
      .roundedRect(-ear, height - kit + 0.5, RACK_FRONT_MM, kit - 1, 1.2)
      .fillAndStroke('#2b2f35', '#4a535e');
    screws(kit, height - kit);
  }
  doc
    .roundedRect(plate ? -ear : 0, 0.5, plate ? RACK_FRONT_MM : model.widthMm, height - 1, 1.2)
    .fillAndStroke(model.color, '#4a535e');
  if (plate) screws(height, 0);
  for (const bay of model.moduleBays) if (bay.face === face) drawBay(doc, bay);
  for (const element of allElements(model)) if (element.face === face) drawElement(doc, element);

  const ids = new Map((net.portsByOwner.get(device.id) ?? []).map((p) => [p.modelKey, p.id]));
  for (const port of cachedLayout(model).ports) {
    if (port.face !== face) continue;
    doc.save().translate(port.xMm, port.yMm);
    drawPort(doc, port);
    const cable = net.cables.get(net.endByPort.get(ids.get(port.key) ?? '')?.cableId ?? '');
    if (cable) {
      const { wMm: w, hMm: h } = port;
      doc
        .lineWidth(0.5)
        .roundedRect(-w * 0.29, -h * 0.27, w * 0.58, h * 0.54, 1)
        .fillAndStroke(cable.color, '#ffffff');
    }
    doc.restore();
    if (port.function === 'power_in') continue;
    const { xMm, yMm, anchor } = labelSpot(model, port);
    const color = isDark(model.color) ? '#d5dae0' : '#2a2f36';
    centred(doc, port.label, xMm, yMm, 3.6, color, anchor === 'end' ? 'right' : 'center');
  }
}

/** In a mounting kit: a tray that makes a small device as wide as the rack. */
const isKit = ({ model, mount }: Device) => !model.ears && (mount === 'front' || mount === 'rear');

function drawBay(doc: Pdf, { xMm: x, yMm: y, wMm: w, hMm: h, module }: ModuleBay): void {
  doc
    .lineWidth(0.6)
    .roundedRect(x, y, w, h, 1)
    .fillAndStroke(module ? '#a9b0b8' : '#1f242a', '#5b6672');
}

function drawElement(doc: Pdf, { kind, xMm: x, yMm: y, wMm: w, hMm: h }: ModelElement): void {
  doc.lineWidth(0.8);
  switch (kind) {
    case 'display':
      doc.roundedRect(x, y, w, h, 2).fillAndStroke('#123a46', '#2a2f36');
      return;
    case 'fan':
      doc.circle(x + w / 2, y + h / 2, Math.min(w, h) / 2).fill('#15181c');
      doc.circle(x + w / 2, y + h / 2, Math.min(w, h) / 6).fill('#4a5058');
      return;
    case 'drive-bay':
      doc.roundedRect(x, y, w, h, 1).fillAndStroke('#3b4149', '#15181c');
      return;
    case 'vent': {
      const count = Math.floor(w / 6);
      for (let i = 0; i < count; i++) {
        const at = x + ((i + 0.5) * w) / count;
        doc.moveTo(at, y).lineTo(at, y + h);
      }
      if (count > 0) doc.lineWidth(2.4).stroke('#0b0d10');
      return;
    }
    case 'cable-ring':
      doc.roundedRect(x, y, w, h, 2).fillAndStroke('#343a42', '#0b0d10');
      return;
    case 'brush':
      doc.rect(x, y, w, h).fillAndStroke('#0f1114', '#343a42');
      return;
    default:
      doc.rect(x, y, w, h).fill('#f2f3f5');
  }
}

const [SHELL, HOLE, PIN] = ['#59626d', '#0d1013', '#c4c8ce'];

/** Around the middle of the port. */
function drawPort(doc: Pdf, port: PlacedPort): void {
  const { wMm: w, hMm: h, portType, flipped, keystone } = port;
  const [l, t] = [-w / 2, -h / 2];
  if (keystone) doc.roundedRect(-8.7, -10.1, 17.4, 20.2, 0.8).fill('#17191d');
  switch (portType) {
    case 'rj45':
    case 'console-rj45':
      doc.save();
      if (flipped) doc.rotate(180);
      doc.roundedRect(l, t, w, h, 0.8).fill(SHELL);
      doc.path(`M${l + 1.3} ${t + 1.3}h${w - 2.6}v7h-2.6v2.4h-${w - 7.8}v-2.4h-2.6z`).fill(HOLE);
      doc.restore();
      return;
    case 'schuko':
      doc.circle(0, 0, w / 2).fill(SHELL);
      doc.circle(0, 0, w / 2 - 3).fill(HOLE);
      doc.circle(-9.5, 0, 2.4).circle(9.5, 0, 2.4).fill(PIN);
      return;
    case 'idc':
      doc.roundedRect(l, t, w, h, 0.6).fill('#e4e7ea');
      doc
        .path(`M${l + 3.2} ${t + 1.5}v${h - 3}m3.3 0v-${h - 3}m3.3 0v${h - 3}`)
        .lineWidth(1)
        .stroke('#9aa5b1');
      return;
    case 'lc-duplex':
      doc.roundedRect(l, t, w, h, 0.8).fill('#2f8f9d');
      doc.rect(-5.4, -2.4, 4.6, 4.8).rect(0.8, -2.4, 4.6, 4.8).fill(HOLE);
      return;
    case 'c13':
    case 'c14':
    case 'c19':
    case 'c20':
      doc.roundedRect(l, t, w, h, 2.5).fill(HOLE);
      doc.path('M-7 -1v5M7 -1v5M0 -5v5').lineWidth(1.8).stroke(PIN);
      return;
    case 'st':
    case 'dc':
      doc.circle(0, 0, w / 2).fill(SHELL);
      doc.circle(0, 0, w / 2 - 1.8).fill(HOLE);
      doc.circle(0, 0, 1.2).fill(PIN);
      return;
    default:
      doc.roundedRect(l, t, w, h, 0.6).fill(SHELL);
      doc.rect(l + 0.9, t + 0.9, w - 1.8, h - 1.8).fill(HOLE);
  }
}
