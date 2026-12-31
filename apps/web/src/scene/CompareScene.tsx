import type { NetworkIndex, ObjectDifference } from '@rackplanner/core';
import type { Face } from '@rackplanner/schema';
import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type Highlight, useTranslate } from '../store.ts';
import { CameraRig } from './CameraRig.tsx';
import { comparedLabels, comparedScene, DIFFERENCE_COLORS, litBy, spotOf } from './compare.ts';
import type { Pick } from './picking.ts';
import { CANVAS_OPTIONS, Floor, hasWebgl, Lighting, Pointer, Racks } from './RackView.tsx';
import { LabelLayer } from './SceneLabels.tsx';
import { loadLabelFonts } from './text.ts';

/**
 * The row of one rack in the new or in the old situation. What is the same in both is grey. Does not
 * use the selection of the open drawing: the ids here are those of the comparison.
 */
export function CompareScene(props: {
  net: NetworkIndex;
  rackId: string;
  differences: readonly ObjectDifference[];
  /** Null: everything that is different. */
  chosen: ObjectDifference | null;
  /** Where to look. Every new object moves the camera. */
  look: { side: Face; items: Highlight | null };
  onPick: (hit: Pick | null) => void;
}) {
  const { net, rackId, differences, chosen, look, onPick } = props;
  const t = useTranslate();
  const [supported] = useState(hasWebgl);
  const [fontsReady, setFontsReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void loadLabelFonts().then(() => setFontsReady(true));
  }, []);

  const rowId = net.racks.get(rackId)?.rowId;
  const data = useMemo(() => {
    const racks = [...net.racks.values()].filter((r) => r.rowId === rowId);
    return racks.length > 0 ? comparedScene(net, racks, differences) : null;
  }, [net, rowId, differences]);
  const lit = useMemo(
    () => (chosen ? (spotOf(net, chosen)?.items ?? litBy(net, [])) : litBy(net, differences)),
    [net, chosen, differences],
  );
  const labels = useMemo(
    () => (data ? comparedLabels(net, data, differences, chosen, look.side) : []),
    [net, data, differences, chosen, look.side],
  );

  if (!supported) return <p className="empty-state">{t('noWebgl')}</p>;
  if (!data) return <p className="empty-state">{t('rackNotInVersion')}</p>;
  return (
    <div className="scene" data-visible={visible}>
      {fontsReady && (
        <Canvas frameloop="demand" dpr={[1, 1.5]} {...CANVAS_OPTIONS}>
          <Lighting />
          <Floor data={data} />
          <Racks
            data={data}
            onVisible={() => setVisible(true)}
            highlight={lit}
            mark={DIFFERENCE_COLORS[chosen?.status ?? 'changed']}
          />
          <CameraRig data={data} focus={look} />
          <Pointer data={data} onPick={onPick} />
          <LabelLayer labels={labels} layer={layer} />
        </Canvas>
      )}
      <div className="scene-labels" ref={layer} aria-hidden="true" />
    </div>
  );
}
