import type { NetworkIndex } from '@rackplanner/core';
import type { Device, Dossier } from '@rackplanner/schema';
import { byName } from '../panels/PlacePanels.tsx';
import { Field } from '../ui.tsx';

/** Devices grouped by rack, from the top of the rack down. */
export function DeviceSelect(props: {
  net: NetworkIndex;
  dossier: Dossier;
  label: string;
  value: string;
  /** Text for "none chosen". */
  none?: string;
  include: (device: Device) => boolean;
  onChange: (id: string) => void;
}) {
  const { net, dossier, label, value, none = '–', include, onChange } = props;
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{none}</option>
        {dossier.racks.toSorted(byName).map((rack) => (
          <optgroup key={rack.id} label={rack.name}>
            {(net.devicesByRack.get(rack.id) ?? [])
              .filter(include)
              .toSorted((a, b) => (b.positionU ?? 0) - (a.positionU ?? 0))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}
