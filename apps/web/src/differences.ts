import type { ComparedType, ComparedVersion, Comparison, ObjectDifference } from '@rackplanner/core';
import {
  cableText,
  collator,
  devicePlace,
  fieldName,
  type Language,
  NAMES,
  nameOf,
  portLabel,
  roomName,
  type Translate,
  valueText,
  vlanText,
} from '@rackplanner/text';

/** Differences between two drawings in words. */

export interface DifferenceText {
  name: string;
  /** Where it is, where it went, and what else is different. */
  lines: string[];
}

function nameIn({ net, dossier }: ComparedVersion, type: ComparedType, id: string): string {
  if (type === 'ports') return portLabel(net, id);
  if (type === 'cables') return net.cables.get(id)?.label || '–';
  if (type === 'vlans') return vlanText(dossier.vlans.find((v) => v.id === id));
  return (dossier[type] as { id: string; name: string }[]).find((row) => row.id === id)?.name ?? '?';
}

function placeIn(version: ComparedVersion, type: ComparedType, id: string, language: Language): string {
  const { net, dossier } = version;
  const siteOf = (siteId: string | undefined) => dossier.sites.find((s) => s.id === siteId)?.name;
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(', ');
  switch (type) {
    case 'devices':
      return devicePlace(net, id, language);
    case 'cables': {
      const kind = net.cables.get(id)?.kind;
      return join(cableText(net, id).replace(/^.*?: /, ''), kind && nameOf(NAMES.cableKind, kind, language));
    }
    case 'racks': {
      const rack = net.racks.get(id);
      const row = dossier.rackRows.find((r) => r.id === rack?.rowId);
      return join(siteOf(rack?.siteId), roomName(dossier, row?.roomId ?? null), row?.name);
    }
    case 'rackRows':
      return join(roomName(dossier, dossier.rackRows.find((r) => r.id === id)?.roomId ?? null));
    case 'rooms':
      return join(siteOf(dossier.rooms.find((r) => r.id === id)?.siteId));
    case 'endpoints': {
      const endpoint = net.endpoints.get(id);
      const kind = endpoint && nameOf(NAMES.endpointKind, endpoint.kind, language);
      return join(roomName(dossier, endpoint?.roomId ?? null), kind);
    }
    default:
      return '';
  }
}

export function differenceText(
  { before, after }: Pick<Comparison, 'before' | 'after'>,
  { type, id, status, fields }: ObjectDifference,
  t: Translate,
  language: Language,
): DifferenceText {
  const shown = status === 'removed' ? before : after;
  const place = placeIn(shown, type, id, language);
  const lines: string[] = [];
  if (status === 'moved') lines.push(`${placeIn(before, type, id, language)} → ${place}`);
  else if (place) lines.push(place);
  const model = type === 'devices' && shown.net.devices.get(id)?.model;
  if (model && (status === 'added' || status === 'removed')) {
    lines.push(`${model.vendor} ${model.model}`.trim());
  }
  for (const { field, before: was, after: is } of fields) {
    const [a, b] = [
      valueText(field, was, before.dossier, language),
      valueText(field, is, after.dossier, language),
    ];
    // Only the modules or the ports of the model are different.
    const change = a === b ? t('contentsChanged') : `${a} → ${b}`;
    lines.push(`${fieldName(field, language)}: ${change}`);
  }
  return { name: nameIn(shown, type, id), lines };
}

/** In the order in which people look for them: by name, with the numbers in it as numbers. */
export function sortedDifferences(
  { before, after }: Pick<Comparison, 'before' | 'after'>,
  differences: readonly ObjectDifference[],
): ObjectDifference[] {
  const name = (d: ObjectDifference) => nameIn(d.status === 'removed' ? before : after, d.type, d.id);
  return differences
    .map((d) => [name(d), d] as const)
    .toSorted(([a], [b]) => collator.compare(a, b))
    .map(([, d]) => d);
}
