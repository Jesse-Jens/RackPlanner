import type { Dossier } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';

/** Finds anything in a drawing by what a person knows about it: a name, address, port, label or VLAN. */
export interface SearchHit {
  kind: 'site' | 'room' | 'rack' | 'device' | 'port' | 'endpoint' | 'cable' | 'vlan';
  id: string;
  /** The value that matched, when that is not the name that is shown anyway. */
  via: string | null;
  /** Lower is better. */
  score: number;
}

const ORDER: Record<SearchHit['kind'], number> = {
  device: 0,
  endpoint: 1,
  rack: 2,
  vlan: 3,
  cable: 4,
  port: 5,
  room: 6,
  site: 7,
};

const hexOf = (text: string) => text.replace(/[\s:.-]/g, '').toUpperCase();

export function searchDossier(net: NetworkIndex, dossier: Dossier, query: string): SearchHit[] {
  const wanted = query.trim().toLowerCase();
  const words = wanted.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  // A piece of a MAC address in any notation. Short pieces of only letters would match half the names.
  const hex = /^[0-9a-f\s:.-]+$/i.test(wanted) && hexOf(wanted).length >= 4 ? hexOf(wanted) : null;
  const vid = /^(?:vlan\s*)?(\d{1,4})$/.exec(wanted)?.[1];

  const hits: SearchHit[] = [];
  const scoreOf = (text: string): number | null => {
    const lower = text.toLowerCase();
    if (lower === wanted) return 0;
    if (lower.startsWith(wanted)) return 1;
    return words.every((w) => lower.includes(w)) ? 2 : null;
  };
  /** The name counts most; then the other values, each on its own. */
  const look = (
    kind: SearchHit['kind'],
    id: string,
    name: string,
    more: { text?: readonly (string | null | undefined)[]; mac?: string | null } = {},
  ) => {
    const byName = scoreOf(name);
    if (byName !== null) return hits.push({ kind, id, via: null, score: byName });
    if (hex && more.mac && hexOf(more.mac).includes(hex)) {
      return hits.push({ kind, id, via: more.mac, score: hexOf(more.mac) === hex ? 0 : 1 });
    }
    for (const text of more.text ?? []) {
      const score = text ? scoreOf(text) : null;
      if (text && score !== null) return hits.push({ kind, id, via: text, score: score + 0.5 });
    }
  };

  for (const site of dossier.sites) look('site', site.id, site.name, { text: [site.address] });
  for (const room of dossier.rooms) look('room', room.id, room.name, { text: [room.floor] });
  for (const rack of dossier.racks) look('rack', rack.id, rack.name);
  for (const d of dossier.devices) {
    const model = `${d.model.vendor} ${d.model.model}`.trim();
    look('device', d.id, d.name, { mac: d.mac, text: [d.managementIp, d.serial, d.externalId, model] });
  }
  for (const e of dossier.endpoints) look('endpoint', e.id, e.name, { mac: e.mac, text: [e.ip] });
  for (const cable of dossier.cables) if (cable.label) look('cable', cable.id, cable.label);
  for (const vlan of dossier.vlans) {
    if (vid && vlan.vid === Number(vid)) hits.push({ kind: 'vlan', id: vlan.id, via: null, score: 0 });
    else look('vlan', vlan.id, vlan.name, { text: [vlan.subnet] });
  }

  // "SW1 12" is port 12 of SW1. Only the name of the device is not enough: that would list every port.
  const last = words.at(-1) ?? '';
  const number = /^\d+$/.test(last) ? Number(last) : null;
  for (const port of dossier.ports) {
    if (port.modelKey.endsWith(':back')) continue;
    const owner = net.devices.get(port.deviceId ?? '')?.name.toLowerCase();
    const description = net.configs.get(port.id)?.description ?? '';
    if (description && scoreOf(description) !== null) {
      hits.push({ kind: 'port', id: port.id, via: description, score: (scoreOf(description) ?? 0) + 0.5 });
      continue;
    }
    if (!owner) continue;
    const name = port.name.toLowerCase();
    const own =
      number === null
        ? name.includes(last)
        : name.split(/\D+/).some((part) => part !== '' && Number(part) === number);
    const rest = words.slice(0, -1);
    if (!own || !rest.every((w) => owner.includes(w) || name.includes(w))) continue;
    // Without the name of a device, only an exact port name is worth showing.
    if (rest.length === 0 && name !== last) continue;
    const exact = rest.join(' ') === owner && (name === last || number !== null);
    hits.push({ kind: 'port', id: port.id, via: null, score: exact ? 0 : 2 });
  }
  return hits.toSorted((a, b) => a.score - b.score || ORDER[a.kind] - ORDER[b.kind]);
}
