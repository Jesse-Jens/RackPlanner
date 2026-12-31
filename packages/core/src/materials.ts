import type {
  CableKind,
  DeviceCategory,
  Dossier,
  TransceiverConnector,
  TransceiverKind,
} from '@rackplanner/schema';
import { withOriginalIds } from './copy.ts';
import { orderLengthMm } from './length.ts';
import { indexNetwork } from './network.ts';

/** In the order of the list. */
export const MATERIAL_GROUPS = [
  'racks',
  'devices',
  'modules',
  'panels',
  'transceivers',
  'cables',
  'fixed',
] as const;
export type MaterialGroup = (typeof MATERIAL_GROUPS)[number];

export type Material =
  | { group: 'racks'; heightU: number; widthMm: number; outerDepthMm: number }
  | { group: 'devices' | 'panels' | 'modules'; vendor: string; model: string; partNumber: string }
  | {
      group: 'transceivers';
      kind: TransceiverKind;
      connector: TransceiverConnector;
      speedMbps: number | null;
    }
  /** Null: the length was never recorded. */
  | { group: 'cables' | 'fixed'; kind: CableKind; lengthMm: number | null; color: string };

export interface MaterialLine {
  key: string;
  material: Material;
  /** In the drawing itself. */
  total: number;
  /** What has to be there that the current network does not have in that place. */
  needed: number;
  /** What is no longer used, and may serve somewhere else. */
  freed: number;
}

const PANELS: ReadonlySet<DeviceCategory> = new Set([
  'patch_panel',
  'fiber_panel',
  'cable_manager',
  'brush_panel',
  'blank',
  'shelf',
  'drawer',
]);

/** What every object in a drawing is made of, under an id that means the same in a copy. */
function parts(drawing: Dossier): Map<string, Material[]> {
  const { dossier } = withOriginalIds(drawing);
  const net = indexNetwork(dossier);
  const list = new Map<string, Material[]>();
  for (const { id, heightU, widthMm, outerDepthMm } of dossier.racks) {
    list.set(id, [{ group: 'racks', heightU, widthMm, outerDepthMm }]);
  }
  for (const { id, model } of dossier.devices) {
    const group = PANELS.has(model.category) ? 'panels' : 'devices';
    const named = (m: { vendor: string; model: string; partNumber?: string | undefined }) => ({
      vendor: m.vendor,
      model: m.model,
      partNumber: m.partNumber ?? '',
    });
    const modules = model.moduleBays.flatMap(({ module }): Material[] =>
      module ? [{ group: 'modules', ...named(module) }] : [],
    );
    list.set(id, [{ group, ...named(model) }, ...modules]);
  }
  for (const { id, kind, connector, speedMbps } of dossier.transceivers) {
    list.set(id, [{ group: 'transceivers', kind, connector, speedMbps }]);
  }
  for (const { id, kind, color, lengthMm } of dossier.cables) {
    // Cabling of the building ends at the back of a panel or an outlet. It is laid, not bought by the piece.
    const fixed = (net.endsByCable.get(id) ?? []).some(({ portId }) =>
      net.ports.get(portId ?? '')?.modelKey.endsWith(':back'),
    );
    const length = lengthMm === null || fixed ? lengthMm : orderLengthMm(lengthMm, 0);
    list.set(id, [{ group: fixed ? 'fixed' : 'cables', kind, lengthMm: length, color: color.toLowerCase() }]);
  }
  return list;
}

/**
 * Everything a drawing is built with. Compared with the current drawing it also says what a design adds
 * and what it leaves over, object by object: a cable that is replugged is still the same cable.
 */
export function listMaterials(drawing: Dossier, current: Dossier | null = null): MaterialLine[] {
  const [now, then] = [parts(drawing), current ? parts(current) : new Map<string, Material[]>()];
  const lines = new Map<string, MaterialLine>();
  const count = (material: Material, field: 'total' | 'needed' | 'freed') => {
    const key = Object.values(material).join('|');
    const line = lines.get(key) ?? { key, material, total: 0, needed: 0, freed: 0 };
    line[field]++;
    lines.set(key, line);
  };
  for (const material of [...now.values()].flat()) count(material, 'total');
  if (current) {
    for (const id of new Set([...now.keys(), ...then.keys()])) {
      const [is, was] = [[...(now.get(id) ?? [])], [...(then.get(id) ?? [])]];
      const key = (m: Material) => Object.values(m).join('|');
      for (const material of is) {
        const same = was.findIndex((m) => key(m) === key(material));
        if (same < 0) count(material, 'needed');
        else was.splice(same, 1);
      }
      for (const material of was) count(material, 'freed');
    }
  }
  const order = (l: MaterialLine) => MATERIAL_GROUPS.indexOf(l.material.group);
  return [...lines.values()].toSorted((a, b) => order(a) - order(b));
}
