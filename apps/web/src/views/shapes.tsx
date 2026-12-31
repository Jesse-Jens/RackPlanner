import { allElements, faceHeightMm, labelSpot, type PlacedPort, RACK_FRONT_MM } from '@rackplanner/core';
import type { DeviceModelDefinition, Face, ModelElement, ModuleBay } from '@rackplanner/schema';
import { isDark } from '../scene/text.ts';

/** Shapes on the face of a device, in millimetres. Shared by the rack views and the model builder. */

export function PortShape({ port }: { port: PlacedPort }) {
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
    case 'st':
    case 'dc':
      return (
        <>
          <circle r={w / 2} className="port-shell" />
          <circle r={w / 2 - 1.8} className="port-hole" />
          <circle r={1.2} className="port-pin" />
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

export function ElementShape({ element }: { element: ModelElement }) {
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

/** Cover of an empty slot, or the front of the module that is in it. */
export function BayShape({ bay }: { bay: ModuleBay }) {
  const { xMm: x, yMm: y, wMm: w, hMm: h, module } = bay;
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx={1} className={module ? 'bay bay--filled' : 'bay'} />
      {!module &&
        [x + 4, x + w - 4].map((cx) => (
          <circle key={cx} cx={cx} cy={y + h / 2} r={2} className="device-screw" />
        ))}
    </>
  );
}

export function PortText({ model, port }: { model: DeviceModelDefinition; port: PlacedPort }) {
  if (port.function === 'power_in') return null;
  const { xMm, yMm, anchor } = labelSpot(model, port);
  return (
    <text
      x={xMm - port.xMm}
      y={yMm - port.yMm}
      textAnchor={anchor}
      className={isDark(model.color) ? 'port-number port-number--light' : 'port-number'}
    >
      {port.label}
    </text>
  );
}

export function KeystoneShape() {
  return <rect x={-8.7} y={-10.1} width={17.4} height={20.2} rx={0.8} className="keystone" />;
}

/** The front plate with everything on it that is not a port. */
export function PlateShapes(props: {
  model: DeviceModelDefinition;
  face: Face;
  fromX?: number;
  toX?: number;
  /** In a mounting kit: a tray that makes a small device as wide as the rack. */
  kitHeightMm?: number | null;
}) {
  const {
    model,
    face,
    fromX = Number.NEGATIVE_INFINITY,
    toX = Number.POSITIVE_INFINITY,
    kitHeightMm,
  } = props;
  const height = faceHeightMm(model);
  const ear = (RACK_FRONT_MM - model.widthMm) / 2;
  const plate = face === 'front' && model.ears;
  const seen = ({ face: f, xMm, wMm }: ModelElement | ModuleBay) =>
    f === face && xMm < toX && xMm + wMm > fromX;
  const screws = (h: number, top: number) =>
    [-ear / 2, model.widthMm + ear / 2].flatMap((x) =>
      [top + 7, top + h - 7].map((y) => (
        <circle key={`${x}|${y}`} cx={x} cy={y} r={2.4} className="device-screw" />
      )),
    );
  return (
    <>
      {face === 'front' && kitHeightMm && (
        <>
          <rect
            x={-ear}
            y={height - kitHeightMm + 0.5}
            width={RACK_FRONT_MM}
            height={kitHeightMm - 1}
            rx={1.2}
            className="kit-plate"
          />
          {screws(kitHeightMm, height - kitHeightMm)}
        </>
      )}
      <rect
        x={plate ? -ear : 0}
        y={0.5}
        width={plate ? RACK_FRONT_MM : model.widthMm}
        height={height - 1}
        rx={1.2}
        fill={model.color}
        className="device-plate"
      />
      {plate && screws(height, 0)}
      {model.moduleBays.filter(seen).map((bay) => (
        <BayShape key={bay.id} bay={bay} />
      ))}
      {allElements(model)
        .filter(seen)
        .map((e) => (
          <ElementShape key={`${e.kind}|${e.xMm}|${e.yMm}`} element={e} />
        ))}
    </>
  );
}
