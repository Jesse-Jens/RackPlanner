import { cachedLayout, occupiedU, type PlacedPort, U_MM } from '@rackplanner/core';
import type { Device, DeviceModelDefinition, Face } from '@rackplanner/schema';
import { memo } from 'react';
import { useStore } from '../store.ts';
import { KeystoneShape, PlateShapes, PortShape, PortText } from './shapes.tsx';

/**
 * One face of a device in millimetres, origin top-left of the chassis. Used by the elevation and by
 * the enlarged ends of a path.
 */

const FacePort = memo(function FacePort(props: {
  placed: PlacedPort;
  portId: string | undefined;
  color: string | null;
  mark: 'on-path' | 'selected' | null;
  model: DeviceModelDefinition;
}) {
  const { placed, portId, color, mark, model } = props;
  const { xMm, yMm, wMm: w, hMm: h } = placed;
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
      {placed.keystone && <KeystoneShape />}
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
      <PortText model={model} port={placed} />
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
  const ports = new Map((net?.portsByOwner.get(device.id) ?? []).map((p) => [p.modelKey, p.id]));
  const inKit = !model.ears && (device.mount === 'front' || device.mount === 'rear');
  return (
    <g>
      <PlateShapes
        model={model}
        face={face}
        fromX={fromX}
        toX={toX}
        kitHeightMm={inKit ? occupiedU(model) * U_MM : null}
      />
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
              model={model}
            />
          );
        })}
    </g>
  );
});
