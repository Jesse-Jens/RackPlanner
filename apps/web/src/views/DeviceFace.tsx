import { cachedLayout, faceHeightMm, type PlacedPort, RACK_FRONT_MM } from '@rackplanner/core';
import type { Device, Face, ModelElement } from '@rackplanner/schema';
import { memo } from 'react';
import { isDark } from '../scene/text.ts';
import { useStore } from '../store.ts';

/**
 * One face of a device in millimetres, origin top-left of the chassis. Used by the elevation and by
 * the enlarged ends of a path.
 */

function PortShape({ port }: { port: PlacedPort }) {
  const { wMm: w, hMm: h, portType, flipped } = port;
  const [l, t] = [-w / 2, -h / 2];
  switch (portType) {
    case 'rj45':
    case 'console-rj45':
      return (
        <g transform={flipped ? 'rotate(180)' : undefined}>
          <rect x={l} y={t} width={w} height={h} rx={0.8} className="port-shell" />
          <path
            d={`M${l + 1.3} ${t + 1.3}h${w - 2.6}v7h-2.6v2.4h-${w - 7.8}v-2.4h-2.6z`}
            className="port-hole"
          />
        </g>
      );
    case 'schuko':
      return (
        <>
          <circle r={w / 2} className="port-shell" />
          <circle r={w / 2 - 3} className="port-hole" />
          <circle cx={-9.5} r={2.4} className="port-pin" />
          <circle cx={9.5} r={2.4} className="port-pin" />
        </>
      );
    case 'idc':
      return (
        <>
          <rect x={l} y={t} width={w} height={h} rx={0.6} className="port-block" />
          <path d={`M${l + 3.2} ${t + 1.5}v${h - 3}m3.3 0v-${h - 3}m3.3 0v${h - 3}`} className="port-slots" />
        </>
      );
    case 'lc-duplex':
      return (
        <>
          <rect x={l} y={t} width={w} height={h} rx={0.8} className="port-fiber" />
          <rect x={-5.4} y={-2.4} width={4.6} height={4.8} className="port-hole" />
          <rect x={0.8} y={-2.4} width={4.6} height={4.8} className="port-hole" />
        </>
      );
    case 'c13':
    case 'c14':
    case 'c19':
    case 'c20':
      return (
        <>
          <rect x={l} y={t} width={w} height={h} rx={2.5} className="port-hole" />
          <path d="M-7 -1v5M7 -1v5M0 -5v5" className="port-pins" />
        </>
      );
    default:
      return (
        <>
          <rect x={l} y={t} width={w} height={h} rx={0.6} className="port-shell" />
          <rect x={l + 0.9} y={t + 0.9} width={w - 1.8} height={h - 1.8} className="port-hole" />
        </>
      );
  }
}

function ElementShape({ element }: { element: ModelElement }) {
  const { kind, xMm: x, yMm: y, wMm: w, hMm: h } = element;
  switch (kind) {
    case 'display':
      return <rect x={x} y={y} width={w} height={h} rx={2} className="element-display" />;
    case 'fan':
      return (
        <>
          <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) / 2} className="element-dark" />
          <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) / 6} className="element-mid" />
        </>
      );
    case 'drive-bay':
      return <rect x={x} y={y} width={w} height={h} rx={1} className="element-bay" />;
    case 'vent':
      return <path d={slots(x, y, w, h)} className="element-vent" />;
    case 'cable-ring':
      return <rect x={x} y={y} width={w} height={h} rx={2} className="element-ring" />;
    case 'brush':
      return <rect x={x} y={y} width={w} height={h} className="element-brush" />;
    default:
      return <rect x={x} y={y} width={w} height={h} className="element-label" />;
  }
}

function slots(x: number, y: number, w: number, h: number): string {
  const count = Math.floor(w / 6);
  return Array.from({ length: count }, (_, i) => `M${x + ((i + 0.5) * w) / count} ${y}v${h}`).join('');
}

const FacePort = memo(function FacePort(props: {
  placed: PlacedPort;
  portId: string | undefined;
  color: string | null;
  mark: 'on-path' | 'selected' | null;
  dark: boolean;
}) {
  const { placed, portId, color, mark, dark } = props;
  const { xMm, yMm, wMm: w, hMm: h, flipped } = placed;
  const numberY = (flipped ? 1 : -1) * (h / 2 + 2.6);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hundreds of tab stops would not help; the cable table is the keyboard route
    <g
      transform={`translate(${xMm} ${yMm})`}
      className={`port ${mark ? `port--${mark}` : ''}`}
      data-port={portId}
      onClick={(event) => {
        if (!portId) return;
        event.stopPropagation();
        useStore.getState().select({ kind: 'port', id: portId });
      }}
      onPointerEnter={(event) => {
        if (portId && event.pointerType === 'mouse')
          useStore.getState().setHover({ kind: 'port', id: portId });
      }}
      onPointerLeave={() => useStore.getState().setHover(null)}
    >
      <rect x={-w / 2 - 0.6} y={-h / 2 - 3} width={w + 1.2} height={h + 6} className="port-target" />
      <PortShape port={placed} />
      {color && (
        <rect
          x={-w * 0.29}
          y={-h * 0.27}
          width={w * 0.58}
          height={h * 0.54}
          rx={1}
          fill={color}
          className="port-plug"
        />
      )}
      {mark && (
        <rect
          x={-w / 2 - 1.3}
          y={-h / 2 - 1.3}
          width={w + 2.6}
          height={h + 2.6}
          rx={1.4}
          className="port-mark"
        />
      )}
      {placed.function !== 'power_in' && (
        <text y={numberY} className={dark ? 'port-number port-number--light' : 'port-number'}>
          {/\d/.test(placed.name) ? placed.number : placed.name}
        </text>
      )}
    </g>
  );
});

export const DeviceFace = memo(function DeviceFace(props: {
  device: Device;
  face: Face;
  /** Part of the width to draw, for a close-up. */
  fromX?: number;
  toX?: number;
}) {
  const { device, face, fromX = Number.NEGATIVE_INFINITY, toX = Number.POSITIVE_INFINITY } = props;
  const net = useStore((s) => s.net);
  // Text instead of a set, so a device is only drawn again when something changes on its own ports.
  const onPath = useStore((s) =>
    [...(s.highlight?.portIds ?? [])].filter((id) => s.net?.ports.get(id)?.deviceId === device.id).join(' '),
  );
  const selectedPort = useStore((s) => {
    const { selection } = s;
    if (selection?.kind !== 'port') return null;
    return s.net?.ports.get(selection.id)?.deviceId === device.id ? selection.id : null;
  });
  const marked = new Set(onPath.split(' '));
  const { model } = device;
  const height = faceHeightMm(model);
  const dark = isDark(model.color);
  const ports = new Map((net?.portsByOwner.get(device.id) ?? []).map((p) => [p.modelKey, p.id]));
  const ear = (RACK_FRONT_MM - model.widthMm) / 2;
  const plate = face === 'front' && model.ears;
  return (
    <g>
      <rect
        x={plate ? -ear : 0}
        y={0.5}
        width={plate ? RACK_FRONT_MM : model.widthMm}
        height={height - 1}
        rx={1.2}
        fill={model.color}
        className="device-plate"
      />
      {plate &&
        [-ear / 2, model.widthMm + ear / 2].flatMap((x) =>
          [7, height - 7].map((y) => (
            <circle key={`${x}|${y}`} cx={x} cy={y} r={2.4} className="device-screw" />
          )),
        )}
      {model.elements
        .filter((e) => e.face === face && e.xMm < toX && e.xMm + e.wMm > fromX)
        .map((e) => (
          <ElementShape key={`${e.kind}|${e.xMm}|${e.yMm}`} element={e} />
        ))}
      {cachedLayout(model)
        .ports.filter((p) => p.face === face && p.xMm - p.wMm < toX && p.xMm + p.wMm > fromX)
        .map((placed) => {
          const portId = ports.get(placed.key);
          const cableId = portId && net?.endByPort.get(portId)?.cableId;
          return (
            <FacePort
              key={placed.key}
              placed={placed}
              portId={portId}
              color={(cableId && net?.cables.get(cableId)?.color) || null}
              mark={
                !portId ? null : portId === selectedPort ? 'selected' : marked.has(portId) ? 'on-path' : null
              }
              dark={dark}
            />
          );
        })}
    </g>
  );
});
