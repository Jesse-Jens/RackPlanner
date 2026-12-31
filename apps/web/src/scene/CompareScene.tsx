import type { NetworkIndex, ObjectDifference } from '@rackplanner/core';
import type { Face } from '@rackplanner/schema';
import { useMemo } from 'react';
import { type Highlight, useTranslate } from '../store.ts';
import { CameraRig } from './CameraRig.tsx';
import { comparedLabels, comparedScene, DIFFERENCE_COLORS, litBy, spotOf } from './compare.ts';
import type { Pick } from './picking.ts';
import { Pointer, Racks, SceneBox } from './RackView.tsx';
import { LabelLayer } from './SceneLabels.tsx';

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

  return (
    <SceneBox data={data} missing={t('rackNotInVersion')}>
      {({ layer, onVisible }) =>
        data && (
          <>
            <Racks
              data={data}
              onVisible={onVisible}
              highlight={lit}
              mark={DIFFERENCE_COLORS[chosen?.status ?? 'changed']}
            />
            <CameraRig data={data} focus={look} />
            <Pointer data={data} onPick={onPick} />
            <LabelLayer labels={labels} layer={layer} />
          </>
        )
      }
    </SceneBox>
  );
}
