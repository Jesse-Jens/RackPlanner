import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { placeOf, portLabel } from '@rackplanner/text';
import { useMemo } from 'react';
import { type Highlight, useTranslate } from '../store.ts';
import { type CameraFocus, CameraRig } from './CameraRig.tsx';
import type { Pick } from './picking.ts';
import { Pointer, Racks, SceneBox, useRowScene } from './RackView.tsx';
import { type Label, LabelLayer } from './SceneLabels.tsx';

/** The row of racks with one cable that stands out, and a name at both of its ends. */
export function StepScene(props: {
  net: NetworkIndex;
  dossier: Dossier;
  rackId: string;
  /** The cable of the step with its ports. Null: nothing stands out. */
  lit: Highlight | null;
  look: CameraFocus;
  onPick: (hit: Pick | null) => void;
}) {
  const { net, dossier, rackId, lit, look, onPick } = props;
  const t = useTranslate();
  const data = useRowScene(net, rackId);
  const labels = useMemo((): Label[] => {
    if (!data || !lit) return [];
    const ends = [...lit.portIds].flatMap((id): Label[] => {
      const at = data.portCentres.get(id);
      return at ? [{ key: id, text: portLabel(net, id), at, tone: 'end', portId: null }] : [];
    });
    const exits = data.cables.flatMap(({ cableId, exit }): Label[] => {
      if (!exit || !lit.cableIds.has(cableId)) return [];
      const text = t('exitTo', { name: placeOf(net, dossier, exit.farPortId) });
      return [{ key: `exit-${cableId}`, text, at: exit.at, tone: 'exit', portId: null }];
    });
    return [...ends, ...exits];
  }, [net, dossier, data, lit, t]);
  return (
    <SceneBox data={data} missing={t('noRacks')}>
      {({ layer, onVisible }) =>
        data && (
          <>
            <Racks data={data} onVisible={onVisible} highlight={lit} />
            <CameraRig data={data} focus={look} />
            <Pointer data={data} onPick={onPick} />
            <LabelLayer labels={labels} layer={layer} />
          </>
        )
      }
    </SceneBox>
  );
}
