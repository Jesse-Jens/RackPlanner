import {
  cachedLayout,
  faceHeightMm,
  isVertical,
  movePart,
  type PartBox,
  type PartRef,
  partBoxes,
  RACK_FRONT_MM,
} from '@rackplanner/core';
import type { DeviceModelDefinition, Face } from '@rackplanner/schema';
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { useTranslate } from '../store.ts';
import { KeystoneShape, PlateShapes, PortShape, PortText } from './shapes.tsx';

/** Whole and half millimetres are easier to read back than whatever the mouse happened to give. */
const snap = (mm: number) => Math.round(mm * 2) / 2;
const ARROWS: Record<string, [x: number, y: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** One side of a model at true proportions. Parts can be selected, dragged and moved with the arrow keys. */
export function FaceEditor(props: {
  model: DeviceModelDefinition;
  face: Face;
  selected: PartRef | null;
  /** Parts with a problem get a red frame; the problem itself is written next to the drawing. */
  wrong: ReadonlySet<PartRef>;
  nameOf: (ref: PartRef) => string;
  onSelect?: (ref: PartRef | null) => void;
  onMove?: (ref: PartRef, dxMm: number, dyMm: number) => void;
}) {
  const { model, face, selected, wrong, nameOf, onSelect, onMove } = props;
  const t = useTranslate();
  const svg = useRef<SVGSVGElement>(null);
  const start = useRef<{ ref: PartRef; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ ref: PartRef; dx: number; dy: number } | null>(null);
  const shown = drag ? movePart(model, drag.ref, drag.dx, drag.dy) : model;

  const height = faceHeightMm(model);
  const upright = isVertical(model);
  const half = (model.ears ? RACK_FRONT_MM : model.widthMm) / 2 + 8;
  const boxes = partBoxes(shown).filter((b) => b.face === face);

  const distance = (event: PointerEvent) => {
    const scale = svg.current?.getScreenCTM()?.a ?? 1;
    const from = start.current;
    return from
      ? { dx: snap((event.clientX - from.x) / scale), dy: snap((event.clientY - from.y) / scale) }
      : { dx: 0, dy: 0 };
  };
  const handlers = (ref: PartRef) => ({
    onPointerDown(event: PointerEvent<SVGRectElement>) {
      if (event.button !== 0) return;
      onSelect?.(ref);
      if (!onMove) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { ref, x: event.clientX, y: event.clientY };
    },
    onPointerMove(event: PointerEvent) {
      if (start.current?.ref === ref) setDrag({ ref, ...distance(event) });
    },
    onPointerUp(event: PointerEvent) {
      if (start.current?.ref !== ref) return;
      const { dx, dy } = distance(event);
      start.current = null;
      setDrag(null);
      if (dx !== 0 || dy !== 0) onMove?.(ref, dx, dy);
    },
    onPointerCancel() {
      start.current = null;
      setDrag(null);
    },
    onKeyDown(event: KeyboardEvent) {
      const step = ARROWS[event.key];
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onSelect?.(ref);
      } else if (step && onMove) {
        event.preventDefault();
        const size = event.shiftKey ? 10 : 1;
        onSelect?.(ref);
        onMove(ref, step[0] * size, step[1] * size);
      }
    },
  });

  return (
    <div className={upright ? 'face-editor face-editor--upright' : 'face-editor'}>
      <svg
        ref={svg}
        viewBox={`${model.widthMm / 2 - half} -8 ${2 * half} ${height + 16}`}
        aria-label={`${model.vendor} ${model.model}, ${t(face)}`}
        role="group"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onSelect?.(null);
        }}
      >
        <PlateShapes model={shown} face={face} />
        {cachedLayout(shown)
          .ports.filter((p) => p.face === face)
          .map((port) => (
            <g key={port.key} transform={`translate(${port.xMm} ${port.yMm})`}>
              {port.keystone && <KeystoneShape />}
              <PortShape port={port} />
              <PortText model={shown} port={port} />
            </g>
          ))}
        {boxes.map((box) => (
          <PartTarget
            key={box.ref}
            box={box}
            name={nameOf(box.ref)}
            state={box.ref === selected ? 'selected' : wrong.has(box.ref) ? 'wrong' : 'normal'}
            handlers={handlers(box.ref)}
          />
        ))}
      </svg>
    </div>
  );
}

function PartTarget(props: {
  box: PartBox;
  name: string;
  state: 'selected' | 'wrong' | 'normal';
  handlers: React.SVGProps<SVGRectElement>;
}) {
  const { box, name, state, handlers } = props;
  return (
    <rect
      x={box.xMm - 1}
      y={box.yMm - 1}
      width={box.wMm + 2}
      height={box.hMm + 2}
      rx={1.2}
      className={`part part--${state}`}
      role="button"
      tabIndex={0}
      aria-label={name}
      aria-pressed={state === 'selected'}
      data-part={box.ref}
      {...handlers}
    />
  );
}
