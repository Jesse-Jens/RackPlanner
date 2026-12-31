import {
  checkPlacement,
  dropSpot,
  faceHeightMm,
  isPlaceable,
  type PlacementIssue,
  type Spot,
  suggestName,
} from '@rackplanner/core';
import type { DeviceModelDefinition, Face } from '@rackplanner/schema';
import { translator } from '@rackplanner/text';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import { useLibrary } from '../library.ts';
import { useLibraryPrefs } from '../library-prefs.ts';
import { useStore } from '../store.ts';

/**
 * Dragging a model from the library into the rack, or a device to another place. Made with pointer
 * events, because the drag and drop of browsers does not work on a touch screen.
 */
export type DragItem =
  | { kind: 'model'; id: string; name: string; model: DeviceModelDefinition }
  | { kind: 'device'; id: string; name: string; model: DeviceModelDefinition };

export interface DropTarget {
  rackId: string;
  side: Face;
  spot: Spot;
  issues: PlacementIssue[];
}

interface Drag {
  item: DragItem | null;
  x: number;
  y: number;
  target: DropTarget | null;
}
const IDLE: Drag = { item: null, x: 0, y: 0, target: null };
export const useDrag = create<Drag>()(() => IDLE);

/** Movement before a press counts as dragging, so a click with an unsteady hand stays a click. */
const THRESHOLD_PX = 6;
const EDGE_PX = 48;

interface Hold {
  /** Position of the pointer inside the device; null when it comes from a list. */
  xMm: number;
  yMm: number;
}

function drawingAt(x: number, y: number) {
  for (const element of document.elementsFromPoint(x, y)) {
    const svg = element.closest<SVGSVGElement>('svg[data-rack]');
    const matrix = svg?.getScreenCTM();
    if (svg && matrix) return { svg, point: new DOMPoint(x, y).matrixTransform(matrix.inverse()) };
  }
  return null;
}

function targetAt(item: DragItem, hold: Hold | null, x: number, y: number): DropTarget | null {
  const { net, side } = useStore.getState();
  const found = drawingAt(x, y);
  const rack = net?.racks.get(found?.svg.dataset.rack ?? '');
  if (!net || !found || !rack) return null;
  const items = net.devicesByRack.get(rack.id) ?? [];
  const device = item.kind === 'device' ? net.devices.get(item.id) : undefined;
  const candidate = { ...device, id: item.kind === 'device' ? item.id : 'new-device', model: item.model };
  const height = Number(found.svg.dataset.height);
  const pointerMm = height - found.point.y;
  const spot = dropSpot(rack, items, candidate, {
    side,
    pointerMm,
    bottomMm: pointerMm - (hold ? hold.yMm : faceHeightMm(item.model) / 2),
    centerMm: (side === 'front' ? 1 : -1) * (found.point.x - (hold?.xMm ?? 0)),
  });
  const issues = checkPlacement(rack, items, { ...candidate, ...spot });
  return { rackId: rack.id, side, spot, issues };
}

async function drop(item: DragItem, target: DropTarget): Promise<void> {
  const { net, edit, select, notify, language } = useStore.getState();
  const t = translator(language);
  const { rackId, spot, issues } = target;
  if (!isPlaceable(issues)) return notify('problem', t('doesNotFitThere', { name: item.name }));
  if (item.kind === 'device') {
    if (edit((e) => e.moveDevice(item.id, { rackId, ...spot }), t('moved', { name: item.name }))) {
      select({ kind: 'device', id: item.id });
    }
    return;
  }
  const model = await useLibrary.getState().fetchModel(item.id);
  if (!model) return notify('problem', t('libraryFailed'));
  let id = '';
  const { definition } = model;
  const name = suggestName(definition.category, net?.devices.values() ?? []);
  const done = edit(
    (e) => {
      id = e.addDevice({ ...spot, rackId, modelId: model.id, name, model: definition }).id;
    },
    t('placed', { name }),
  );
  if (!done) return;
  useLibraryPrefs.getState().used(model.id);
  select({ kind: 'device', id });
}

/** Call this from `onPointerDown`. Nothing happens until the pointer really moves. */
export function startDrag(event: ReactPointerEvent, item: DragItem): void {
  if (event.button !== 0 || !event.isPrimary) return;
  const start = { x: event.clientX, y: event.clientY };
  const drawing = drawingAt(start.x, start.y);
  let hold: Hold | null = null;
  if (item.kind === 'device' && drawing) {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const scale = drawing.svg.getScreenCTM()?.a ?? 1;
    hold = {
      xMm: (start.x - (box.left + box.right) / 2) / scale,
      yMm: (box.bottom - start.y) / scale,
    };
  }
  let active = false;
  let last = start;

  const show = () => {
    const target = targetAt(item, hold, last.x, last.y);
    const old = useDrag.getState().target;
    const same = JSON.stringify(old) === JSON.stringify(target);
    useDrag.setState({ item, x: last.x, y: last.y, target: same ? old : target });
  };
  /** A tall rack does not fit on the screen: near the edge the drawing scrolls along. */
  const scroll = () => {
    const scroller = drawingAt(last.x, last.y)?.svg.parentElement;
    if (!scroller) return;
    const { top, bottom } = scroller.getBoundingClientRect();
    const step = last.y < top + EDGE_PX ? -14 : last.y > bottom - EDGE_PX ? 14 : 0;
    if (step === 0) return;
    scroller.scrollBy(0, step);
    show();
  };
  let timer: ReturnType<typeof setInterval> | undefined;

  const onMove = (move: PointerEvent) => {
    if (move.pointerId !== event.pointerId) return;
    last = { x: move.clientX, y: move.clientY };
    if (!active && Math.hypot(last.x - start.x, last.y - start.y) < THRESHOLD_PX) return;
    if (!active) timer = setInterval(scroll, 40);
    active = true;
    move.preventDefault();
    show();
  };
  // Without this the browser selects text along the way, and drags that text the next time.
  const refuse = (other: Event) => other.preventDefault();
  const stop = () => {
    clearInterval(timer);
    window.removeEventListener('selectstart', refuse);
    window.removeEventListener('dragstart', refuse);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('keydown', onKey, true);
    useDrag.setState(IDLE);
  };
  const onUp = (up: PointerEvent) => {
    if (up.pointerId !== event.pointerId) return;
    const { target } = useDrag.getState();
    stop();
    if (!active) return;
    // The browser still sends a click for this; it must not select whatever is under the pointer.
    const swallow = (click: Event) => click.stopPropagation();
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    if (target) void drop(item, target);
  };
  const onKey = (key: KeyboardEvent) => {
    if (key.key !== 'Escape') return;
    key.stopPropagation();
    stop();
  };
  window.addEventListener('selectstart', refuse);
  window.addEventListener('dragstart', refuse);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('keydown', onKey, true);
}
