import { displayU, HALF_FRONT_MM, type PlacedItem, sideOf, U_MM, uRange } from '@rackplanner/core';
import type { Device, Face, Rack } from '@rackplanner/schema';
import { memo, useEffect, useRef, useState } from 'react';
import { useStore, useTranslate } from '../store.ts';
import { DeviceFace } from './DeviceFace.tsx';

const NUMBERS_MM = 34;
const NAMES_MM = 96;
const FRAME_MM = HALF_FRONT_MM + 8;
const ZOOMS = [0.7, 1, 1.4, 2, 2.8];

const Slots = memo(function Slots(props: { rack: Rack; side: Face; chosenU: number | null }) {
  const { rack, side, chosenU } = props;
  const t = useTranslate();
  const select = useStore((s) => s.select);
  return Array.from({ length: rack.heightU }, (_, i) => {
    const u = rack.heightU - i;
    const choose = () => select({ kind: 'slot', rackId: rack.id, u, side });
    return (
      <g
        key={u}
        role="button"
        tabIndex={0}
        aria-label={t('freeAt', { u: displayU(rack, u), side: t(side) })}
        className={`slot ${chosenU === u ? 'slot--chosen' : ''}`}
        transform={`translate(0 ${i * U_MM})`}
        onClick={choose}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          choose();
        }}
      >
        <rect
          x={-FRAME_MM - NUMBERS_MM}
          width={NUMBERS_MM + 2 * FRAME_MM}
          height={U_MM}
          className="slot-target"
        />
        <line x1={-HALF_FRONT_MM} x2={HALF_FRONT_MM} y1={U_MM} y2={U_MM} className="slot-line" />
        <text x={-FRAME_MM - 9} y={U_MM / 2} className="slot-number">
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
  const topOf = (d: Device) => height - ((d.positionU ?? 1) - 1 + d.model.uHeight) * U_MM;

  // Devices on the opposite rails are drawn first; whatever hangs on this side covers them.
  const mounted = devices
    .filter((d) => uRange(d))
    .map((device) => {
      const own = sideOf(device, items);
      const facing = own === 'rear' ? 'rear' : 'front';
      return {
        device,
        here: own === side || own === 'both',
        face: facing === side ? 'front' : 'rear',
      } as const;
    })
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
    m.device.mount !== 'shelf' && (m.here || !covered.has(m.device.positionU ?? 0));

  const leftOf = (d: Device, face: 'front' | 'rear') => {
    if (d.mount !== 'shelf') return -d.model.widthMm / 2;
    const fromLeft = -HALF_FRONT_MM + 20 + (d.xMm ?? 0);
    return face === 'front' ? fromLeft : -fromLeft - d.model.widthMm;
  };

  const selectedPort = selection?.kind === 'port' ? selection.id : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the side decides which ports are in the drawing
  useEffect(() => {
    if (!selectedPort) return;
    scroller.current
      ?.querySelector(`[data-port="${CSS.escape(selectedPort)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedPort, side]);

  const width = NUMBERS_MM + 2 * FRAME_MM + NAMES_MM;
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
          viewBox={`${-NUMBERS_MM - FRAME_MM} -14 ${width} ${height + 28}`}
          style={{ width: `${zoom * 100}%` }}
          role="group"
          aria-label={`${rack.name}, ${t(side)}`}
          className={highlight ? 'has-highlight' : undefined}
        >
          <rect
            x={-FRAME_MM}
            y={-6}
            width={2 * FRAME_MM}
            height={height + 12}
            rx={3}
            className="rack-frame"
          />
          <rect x={-225} y={0} width={450} height={height} className="rack-opening" />
          <Slots
            rack={rack}
            side={side}
            chosenU={selection?.kind === 'slot' && selection.side === side ? selection.u : null}
          />
          {mounted.map(({ device, here, face }) => {
            const active = selection?.kind === 'device' && selection.id === device.id;
            return (
              <g
                key={device.id}
                role="button"
                tabIndex={0}
                aria-label={device.name}
                transform={`translate(${leftOf(device, face)} ${topOf(device)})`}
                className={`device ${here ? '' : 'device--behind'} ${active ? 'device--selected' : ''}`}
                data-device={device.id}
                onClick={() => select({ kind: 'device', id: device.id })}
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
          {mounted.filter(nameOnSide).map((m) => (
            <text
              key={m.device.id}
              x={FRAME_MM + 9}
              y={topOf(m.device) + (m.device.model.uHeight * U_MM) / 2}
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
