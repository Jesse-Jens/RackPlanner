import type { DifferenceStatus, Vec3 } from '@rackplanner/core';
import { useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { placeOf, portLabel, visibleEnds } from '../describe.ts';
import { translator } from '../i18n.ts';
import { useStore } from '../store.ts';
import { type Anchor, arrangeLabels, LABEL_HEIGHT, type Placement } from './arrange.ts';
import type { SceneData } from './build.ts';

export interface Label {
  key: string;
  text: string;
  at: Vec3;
  tone: 'end' | 'exit' | 'hover' | DifferenceStatus;
  portId: string | null;
}

/** Names at the ends of the selected path and at the thing under the pointer, as ordinary HTML. */
export function SceneLabels({ data, layer }: { data: SceneData; layer: RefObject<HTMLDivElement | null> }) {
  const { net, dossier, trace, highlight, hover, language } = useStore();

  const labels = useMemo((): Label[] => {
    if (!net || !dossier) return [];
    const t = translator(language);
    const list: Label[] = [];
    const paths = [...(trace?.paths ?? []), ...(trace?.gateway?.segments ?? [])];
    for (const portId of new Set(paths.flatMap((p) => visibleEnds(net, p)))) {
      const at = data.portCentres.get(portId);
      if (at) list.push({ key: portId, text: portLabel(net, portId), at, tone: 'end', portId });
    }
    if (trace) {
      for (const cable of data.cables) {
        if (!cable.exit || !highlight?.cableIds.has(cable.cableId)) continue;
        const { at, farPortId } = cable.exit;
        const text = t('exitTo', { name: placeOf(net, dossier, farPortId) });
        list.push({ key: `exit-${cable.cableId}`, text, at, tone: 'exit', portId: farPortId });
      }
    }
    if (hover?.kind === 'port') {
      const at = data.portCentres.get(hover.id);
      const cable = net.cables.get(net.endByPort.get(hover.id)?.cableId ?? '');
      const name = portLabel(net, hover.id);
      const text = [name, cable ? cable.label : t('freePort')].filter(Boolean).join(' · ');
      if (at && !list.some((l) => l.text === name)) {
        list.push({ key: `hover-${hover.id}`, text, at, tone: 'hover', portId: null });
      }
    }
    return list;
  }, [net, dossier, trace, highlight, hover, language, data]);
  return <LabelLayer labels={labels} layer={layer} />;
}

/** Keeps labels next to the points in the scene they belong to, without overlap. */
export function LabelLayer(props: { labels: readonly Label[]; layer: RefObject<HTMLDivElement | null> }) {
  const { labels, layer } = props;
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);

  const widths = useRef<number[]>([]);
  useEffect(() => {
    const host = layer.current;
    if (!host) return;
    host.replaceChildren(
      ...labels.map((label) => {
        const node = document.createElement('div');
        node.className = `scene-label scene-label--${label.tone}`;
        const text = document.createElement('span');
        text.textContent = label.text;
        const { portId } = label;
        if (label.tone === 'exit' && portId) {
          // Jumps to the other side. The same step is in the list of the path, for the keyboard.
          text.onclick = () => {
            const { select, requestCamera } = useStore.getState();
            select({ kind: 'port', id: portId });
            requestCamera({ view: 'port', portId });
          };
        }
        node.append(document.createElement('i'), text);
        return node;
      }),
    );
    widths.current = [...host.children].map((node) => (node.lastChild as HTMLElement).offsetWidth);
    invalidate();
  }, [labels, layer, invalidate]);

  const point = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const host = layer.current;
    if (!host) return;
    const shown: { node: HTMLElement; anchor: Anchor }[] = [];
    for (const [i, label] of labels.entries()) {
      const node = host.children[i] as HTMLElement | undefined;
      if (!node) continue;
      point.set(label.at.x, label.at.y, label.at.z).project(camera);
      const visible = point.z < 1 && Math.abs(point.x) < 1 && Math.abs(point.y) < 1;
      node.hidden = !visible;
      if (!visible) continue;
      const x = Math.round(((point.x + 1) / 2) * size.width);
      const y = Math.round(((1 - point.y) / 2) * size.height);
      shown.push({ node, anchor: { x, y, width: widths.current[i] ?? 0 } });
    }
    const places = arrangeLabels(
      shown.map((s) => s.anchor),
      size,
    );
    for (const [i, { node, anchor }] of shown.entries()) {
      const { shift, top } = places[i] as Placement;
      node.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
      const [line, text] = node.children as unknown as [HTMLElement, HTMLElement];
      text.style.transform = `translate(${shift}px, ${top}px)`;
      line.style.top = `${Math.min(0, top + LABEL_HEIGHT)}px`;
      line.style.height = `${top < 0 ? Math.max(0, -top - LABEL_HEIGHT) : top}px`;
    }
  });
  return null;
}
