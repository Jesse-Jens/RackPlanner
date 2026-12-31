import { checkPlacement, displayU, fittingsOf, freeDepthAt, type NetworkIndex } from '@rackplanner/core';
import type { Device, DeviceModelDefinition, Face, LibraryModel, Rack } from '@rackplanner/schema';
import { useStore, useTranslate } from '../store.ts';
import { ModelPicker } from './ModelPicker.tsx';

/** One free or occupied rack unit on one side of the rack. */
export function SlotPanel(props: {
  net: NetworkIndex;
  rack: Rack;
  devices: readonly Device[];
  u: number;
  side: Face;
}) {
  const { net, rack, devices, u, side } = props;
  const t = useTranslate();
  const { edit, select, setSide } = useStore();

  const free = freeDepthAt(rack, devices, u, side);
  const nameOfDevice = (id: string) => net.devices.get(id)?.name ?? '?';
  const other: Face = side === 'front' ? 'rear' : 'front';
  const spot = { mount: side, positionU: u, shelfDeviceId: null, xMm: null } as const;

  const place = (model: LibraryModel, name: string) => {
    let id = '';
    const done = edit(
      (e) => {
        id = e.addDevice({ ...spot, rackId: rack.id, modelId: model.id, name, model: model.definition }).id;
      },
      t('placed', { name }),
    );
    if (done) select({ kind: 'device', id });
  };

  return (
    <section>
      <h2>{t('freeAt', { u: displayU(rack, u), side: t(side) })}</h2>
      {free.status === 'occupied' && <p>{t('occupiedBy', { name: nameOfDevice(free.byId) })}</p>}
      {free.status === 'free' && (
        <p>{t(free.oppositeId ? 'freeDepth' : 'freeDepthFull', { mm: free.maxDepthMm })}</p>
      )}
      {free.status === 'unverifiable' && (
        <p className="issue issue--unverifiable">
          {t('freeDepthUnknown', { name: nameOfDevice(free.oppositeId) })}
        </p>
      )}
      <button
        type="button"
        className="link"
        onClick={() => {
          setSide(other);
          select({ kind: 'slot', rackId: rack.id, u, side: other });
        }}
      >
        {t('placeOpposite')}
      </button>
      {free.status !== 'occupied' && (
        <ModelPicker
          net={net}
          rack={rack}
          accepts={(m) => fittingsOf(m).includes('rails')}
          check={(model: DeviceModelDefinition) =>
            checkPlacement(rack, devices, { ...spot, id: 'new-device', model })
          }
          place={place}
        />
      )}
    </section>
  );
}
