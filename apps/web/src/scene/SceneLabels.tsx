import type { Vec3 } from '@rackplanner/core';
import { useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { placeOf, portLabel, visibleEnds } from '../describe.ts';
import { translator } from '../i18n.ts';
import { useStore } from '../store.ts';
import type { SceneData } from './build.ts';

interface Label {
  key: string;
  text: string;
  at: Vec3;
  tone: 'end' | 'exit' | 'hover';
  portId: string | null;
}

/** Names at the ends of the selected path and at the thing under the pointer, as ordinary HTML. */
export function SceneLabels({ data, layer }: { data: SceneData; layer: RefObject<HTMLDivElement | null> }) {
  const { net, dossier, trace, highlight, hover, language } = useStore();
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);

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
      const text = [portLabel(net, hover.id), cable ? cable.label : t('freePort')]
        .filter(Boolean)
        .join(' · ');
      if (at && !list.some((l) => l.portId === hover.id)) {
        list.push({ key: `hover-${hover.id}`, text, at, tone: 'hover', portId: null });
      }
    }
    return list;
  }, [net, dossier, trace, highlight, hover, language, data]);

  useEffect(() => {
    const host = layer.current;
    if (!host) return;
    host.replaceChildren(
      ...labels.map((label) => {
        const node = document.createElement('div');
        node.className = `scene-label scene-label--${label.tone}`;
        node.textContent = label.text;
        return node;
      }),
    );
    invalidate();
  }, [labels, layer, invalidate]);

  const point = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const host = layer.current;
    if (!host) return;
    for (const [i, label] of labels.entries()) {
      const node = host.children[i] as HTMLElement | undefined;
      if (!node) continue;
      point.set(label.at.x, label.at.y, label.at.z).project(camera);
      const visible = point.z < 1 && Math.abs(point.x) < 1.05 && Math.abs(point.y) < 1.05;
      node.hidden = !visible;
      if (!visible) continue;
      const x = Math.round(((point.x + 1) / 2) * size.width);
      const y = Math.round(((1 - point.y) / 2) * size.height);
      node.style.transform = `translate(${x}px, ${y}px)`;
    }
  });
  return null;
}
