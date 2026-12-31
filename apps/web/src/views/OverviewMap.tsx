import { type NetworkIndex, type RackLink, sideOf, uRange } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { countOf, NAMES, nameOf } from '@rackplanner/text';
import { type KeyboardEvent, useMemo } from 'react';
import { type Selection, useShows, useStore, useTranslate } from '../store.ts';
import { openRack } from '../workspace/view.ts';
import { type LinkLine, layoutMap, PX_PER_U, RACK_HEAD, type RackBox } from './map-layout.ts';

function press(act: () => void) {
  return {
    tabIndex: 0,
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation();
      act();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      act();
    },
  } as const;
}

function MiniRack({ box, selected }: { box: RackBox; selected: boolean }) {
  const { rack, devices } = box;
  const select = useStore((s) => s.select);
  return (
    <g
      role="button"
      {...press(() => select({ kind: 'rack', id: rack.id }))}
      onDoubleClick={() => openRack(rack.id)}
      transform={`translate(${box.x} ${box.y})`}
      className={`map-rack ${selected ? 'is-selected' : ''}`}
      aria-label={`${rack.name}, ${rack.heightU}U`}
    >
      <rect width={box.w} height={box.h} rx={3} className="map-rack-frame" />
      <text x={box.w / 2} y={RACK_HEAD / 2 + 1} className="map-rack-name">
        {rack.name}
      </text>
      <rect
        x={7}
        y={RACK_HEAD}
        width={box.w - 14}
        height={box.h - RACK_HEAD - 4}
        className="map-rack-inside"
      />
      {devices.map((device) => {
        const range = uRange(device);
        if (!range) return null;
        const rear = sideOf(device, devices) === 'rear';
        const h = (range.high - range.low + 1) * PX_PER_U;
        return (
          <rect
            key={device.id}
            x={rear ? 16 : 9}
            width={box.w - (rear ? 32 : 18)}
            y={RACK_HEAD + (rack.heightU - range.high) * PX_PER_U + 0.4}
            height={h - 0.8}
            fill={device.model.color}
            className={rear ? 'map-device map-device--rear' : 'map-device'}
          />
        );
      })}
    </g>
  );
}

function Link({ line, selected }: { line: LinkLine; selected: boolean }) {
  const { select, net } = useStore();
  const names = line.link.rackIds.map((id) => net?.racks.get(id)?.name ?? '?').join(' – ');
  const { x, y, w, h, text } = line.label;
  return (
    <g
      role="button"
      {...press(() => select({ kind: 'link', id: line.id }))}
      className={`map-link ${selected ? 'is-selected' : ''}`}
      aria-label={`${names}: ${text}`}
    >
      <rect x={x} y={y} width={w} height={h} rx={4} />
      <text x={x + w / 2} y={y + h / 2 + 1}>
        {text}
      </text>
    </g>
  );
}

/** All sites, rooms and racks of a drawing with the cables that run between racks. */
export function OverviewMap({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const { internal } = useShows();
  const { language, selection, select } = useStore();
  const layout = useMemo(() => {
    const textOf = (link: RackLink) =>
      [...link.kinds].map(([kind, n]) => `${n}× ${nameOf(NAMES.cableKind, kind, language)}`).join(', ');
    return layoutMap(net, dossier, textOf);
  }, [net, dossier, language]);
  const is = (kind: Selection['kind'], id: string) =>
    selection?.kind === kind && 'id' in selection && selection.id === id;
  if (layout.sites.length === 0)
    return <p className="empty-state">{t(internal ? 'emptyDrawing' : 'emptyView')}</p>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking beside everything clears the selection
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape does the same
    <div className="map" onClick={() => select(null)}>
      <svg
        viewBox={`-2 -2 ${layout.w + 4} ${layout.h + 4}`}
        style={{ width: layout.w * 1.5, maxWidth: '100%' }}
        role="group"
        aria-label={t('overview')}
      >
        {layout.sites.map(({ site, rooms, ...box }) => (
          <g key={site.id}>
            <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={8} className="map-site" />
            <g
              role="button"
              {...press(() => select({ kind: 'site', id: site.id }))}
              className={`map-title ${is('site', site.id) ? 'is-selected' : ''}`}
              aria-label={site.name}
            >
              <text x={box.x + 18} y={box.y + 24} className="map-site-name">
                {site.name}
              </text>
              <text x={box.x + 18} y={box.y + 43} className="map-note">
                {site.address}
              </text>
            </g>
            {rooms.map(({ room, rows, endpoints, ...r }) => (
              <g key={room.id}>
                <rect
                  x={r.x}
                  y={r.y}
                  width={r.w}
                  height={r.h}
                  rx={5}
                  className={`map-room ${is('room', room.id) ? 'is-selected' : ''}`}
                />
                <g
                  role="button"
                  {...press(() => select({ kind: 'room', id: room.id }))}
                  className={`map-title ${is('room', room.id) ? 'is-selected' : ''}`}
                  aria-label={room.name}
                >
                  <text x={r.x + 14} y={r.y + 21} className="map-room-name">
                    {room.name}
                  </text>
                  <text x={r.x + 14} y={r.y + 38} className="map-note">
                    {[room.floor, endpoints > 0 && countOf('endpoint', endpoints, language)]
                      .filter(Boolean)
                      .join(' · ')}
                  </text>
                </g>
                {rows.map(({ row, racks, ...line }) => (
                  <g key={row.id}>
                    <text
                      role="button"
                      {...press(() => select({ kind: 'row', id: row.id }))}
                      x={line.x}
                      y={line.y + line.h - 6}
                      className={`map-note map-row ${is('row', row.id) ? 'is-selected' : ''}`}
                    >
                      {row.name}
                    </text>
                    {racks.map((rack) => (
                      <MiniRack key={rack.rack.id} box={rack} selected={is('rack', rack.rack.id)} />
                    ))}
                  </g>
                ))}
              </g>
            ))}
          </g>
        ))}
        {layout.links.map((line) => (
          <g key={line.id} className={`map-line ${is('link', line.id) ? 'is-selected' : ''}`}>
            <path d={line.path} className="map-line-case" />
            <path d={line.path} />
          </g>
        ))}
        {layout.links.map((line) => (
          <Link key={line.id} line={line} selected={is('link', line.id)} />
        ))}
      </svg>
    </div>
  );
}
