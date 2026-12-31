import { checkPlacement, firstSpot, type NetworkIndex } from '@rackplanner/core';
import type { DeviceModelDefinition, Rack } from '@rackplanner/schema';
import { useStore, useTranslate } from '../store.ts';
import { ModelPicker } from './ModelPicker.tsx';

const TOP = { mount: 'front', positionU: 1, shelfDeviceId: null, xMm: null } as const;

/** The library beside the rack: drag a model to its place, or let it go to the first free one. */
export function LibrarySection({ net, rack }: { net: NetworkIndex; rack: Rack }) {
  const t = useTranslate();
  const { edit, select } = useStore();
  const devices = net.devicesByRack.get(rack.id) ?? [];
  const spotFor = (model: DeviceModelDefinition) => firstSpot(rack, devices, model) ?? TOP;
  return (
    <section>
      <ModelPicker
        net={net}
        rack={rack}
        heading={t('addDevice')}
        hint={t('dragHelp')}
        short
        accepts={() => true}
        check={(model) => checkPlacement(rack, devices, { ...spotFor(model), id: 'new-device', model })}
        place={(model, name) => {
          const { definition } = model;
          let id = '';
          const done = edit(
            (e) => {
              const spot = { ...spotFor(definition), rackId: rack.id, modelId: model.id };
              id = e.addDevice({ ...spot, name, model: definition }).id;
            },
            t('placed', { name }),
          );
          if (done) select({ kind: 'device', id });
        }}
      />
    </section>
  );
}
