import {
  type DevicePose,
  devicePose,
  displayU,
  HALF_FRONT_MM,
  isPlaceable,
  type PlacedItem,
  sideOf,
  U_MM,
  uRange,
} from '@rackplanner/core';
import type { Device, Face, Rack } from '@rackplanner/schema';
import { type KeyboardEvent, memo, useEffect, useRef, useState } from 'react';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { startDrag, useDrag } from '../workspace/drag.ts';
import { DeviceFace } from './DeviceFace.tsx';

const NUMBERS_MM = 34;
const NAMES_MM = 96;
const FRAME_MM = HALF_FRONT_MM + 8;
const ZOOMS = [0.7, 1, 1.4, 2, 2.8];

const Slots = memo(function Slots(props: {
  rack: Rack;
  side: Face;
  chosenU: number | null;
  /** Half the width of the drawn frame. */
  frame: number;
}) {
  const { rack, side, chosenU, frame } = props;
  const t = useTranslate();
  const select = useStore((s) => s.select);
  // What would fit where is of no use to a customer, so there the numbers are only numbers.
  const { internal } = useShows();
  return Array.from({ length: rack.heightU }, (_, i) => {
    const u = rack.heightU - i;
    const choose = () => select({ kind: 'slot', rackId: rack.id, u, side });
    const button = internal && {
      role: 'button',
      tabIndex: 0,
      'aria-label': t('freeAt', { u: displayU(rack, u), side: t(side) }),
      onClick: choose,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        choose();
      },
    };
    return (
      <g
        key={u}
        {...button}
        className={`slot ${internal ? '' : 'slot--plain'} ${chosenU === u ? 'slot--chosen' : ''}`}
        transform={`translate(0 ${i * U_MM})`}
      >
        <rect x={-frame - NUMBERS_MM} width={NUMBERS_MM + 2 * frame} height={U_MM} className="slot-target" />
        <line x1={-HALF_FRONT_MM} x2={HALF_FRONT_MM} y1={U_MM} y2={U_MM} className="slot-line" />
        <text x={-frame - 9} y={U_MM / 2} className="slot-number">
          {displayU(rack, u)}
        </text>
      </g>
    );
  });
});

/** Front or rear view of the rack. The rear is a true rear view, so it is mirrored. */
export function Elevation({ rack, devices }: { rack: Rack; devices: readonly Device[] }) {
  const t = useTranslate();
  const side = useStore((s) => s.side);
  const selection = useStore((s) => s.selection);
  const highlight = useStore((s) => s.highlight);
  const select = useStore((s) => s.select);
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);

  const height = rack.heightU * U_MM;
  const items: readonly PlacedItem[] = devices;
  const topOf = (pose: DevicePose) => height - pose.bottomY - pose.heightMm;

  // Devices on the opposite rails are drawn first; whatever hangs on this side covers them.
  const mounted = devices
    .map((device) => {
      const pose = devicePose(rack, device, items);
      const own = sideOf(device, items);
      const here = pose.upright ? side === 'rear' : own === side || own === 'both';
      const face = (pose.facing === 1 ? 'front' : 'rear') === side ? ('front' as const) : ('rear' as const);
      return { device, pose, here, face };
    })
    // The sides of the cabinet hide an upright power strip from the front.
    .filter(({ pose, here, device }) => (pose.upright ? here : device.positionU !== null))
    .toSorted(
      (a, b) =>
        Number(a.here) - Number(b.here) ||
        Number(a.device.mount === 'shelf') - Number(b.device.mount === 'shelf'),
    );
  const covered = new Set(
    mounted
      .filter((m) => m.here)
      .flatMap(({ device }) => {
        const range = uRange(device);
        return range ? Array.from({ length: range.high - range.low + 1 }, (_, i) => range.low + i) : [];
      }),
  );
  const nameOnSide = (m: (typeof mounted)[number]) =>
    !m.pose.upright && m.device.mount !== 'shelf' && (m.here || !covered.has(m.device.positionU ?? 0));

  const mirror = side === 'front' ? 1 : -1;
  const leftOf = (pose: DevicePose) => mirror * pose.centerX - pose.widthMm / 2;
  const uprights = mounted.filter((m) => m.pose.upright).map((m) => m.pose);
  const frame = Math.max(FRAME_MM, ...uprights.map((p) => Math.abs(p.centerX) + p.widthMm / 2 + 6));

  const selectedPort = selection?.kind === 'port' ? selection.id : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the side decides which ports are in the drawing
  useEffect(() => {
    if (!selectedPort) return;
    scroller.current
      ?.querySelector(`[data-port="${CSS.escape(selectedPort)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedPort, side]);

  const canEdit = useCanEdit();
  const item = useDrag((s) => s.item);
  const target = useDrag((s) => (s.target?.rackId === rack.id && s.target.side === side ? s.target : null));
  const drop =
    item && target
      ? {
          pose: devicePose(rack, { id: item.id, model: item.model, ...target.spot }, items),
          fits: isPlaceable(target.issues),
        }
      : null;

  const width = NUMBERS_MM + 2 * frame + NAMES_MM;
  return (
    <div className="elevation">
      <div className="elevation-zoom">
        <button
          type="button"
          onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)] ?? z)}
          disabled={zoom === ZOOMS[0]}
          aria-label={t('zoomOut')}
        >
          −
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)] ?? z)}
          disabled={zoom === ZOOMS.at(-1)}
          aria-label={t('zoomIn')}
        >
          +
        </button>
      </div>
      <div className="elevation-scroll" ref={scroller}>
        <svg
          viewBox={`${-NUMBERS_MM - frame} -14 ${width} ${height + 28}`}
          style={{ width: `${zoom * 100}%` }}
          role="group"
          aria-label={`${rack.name}, ${t(side)}`}
          className={highlight ? 'has-highlight' : undefined}
          data-rack={rack.id}
          data-height={height}
        >
          <rect x={-frame} y={-6} width={2 * frame} height={height + 12} rx={3} className="rack-frame" />
          <rect x={-225} y={0} width={450} height={height} className="rack-opening" />
          <Slots
            rack={rack}
            side={side}
            frame={frame}
            chosenU={selection?.kind === 'slot' && selection.side === side ? selection.u : null}
          />
          {mounted.map(({ device, pose, here, face }) => {
            const active = selection?.kind === 'device' && selection.id === device.id;
            return (
              <g
                key={device.id}
                role="button"
                tabIndex={0}
                aria-label={device.name}
                transform={`translate(${leftOf(pose)} ${topOf(pose)})`}
                className={`device ${here ? '' : 'device--behind'} ${active ? 'device--selected' : ''} ${item?.id === device.id ? 'device--dragged' : ''}`}
                data-device={device.id}
                onClick={() => select({ kind: 'device', id: device.id })}
                onPointerDown={(e) => {
                  // With a finger the drawing scrolls, until the device is selected.
                  const ready = e.pointerType === 'mouse' || active;
                  if (!canEdit || !here || !ready || useStore.getState().draft) return;
                  startDrag(e, { kind: 'device', id: device.id, name: device.name, model: device.model });
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  select({ kind: 'device', id: device.id });
                }}
              >
                <DeviceFace device={device} face={face} />
              </g>
            );
          })}
          {drop && (
            <g
              transform={`translate(${leftOf(drop.pose)} ${topOf(drop.pose)})`}
              className={`drop ${drop.fits ? '' : 'drop--wrong'}`}
            >
              <rect width={drop.pose.widthMm} height={drop.pose.heightMm} rx={2} />
              <text x={drop.pose.widthMm / 2} y={drop.pose.heightMm / 2}>
                {drop.fits ? '✓' : '✕'}
              </text>
            </g>
          )}
          {mounted.filter(nameOnSide).map((m) => (
            <text
              key={m.device.id}
              x={frame + 9}
              y={topOf(m.pose) + m.pose.heightMm / 2}
              className={`device-name ${m.here ? '' : 'device-name--behind'}`}
            >
              {m.device.name}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}
