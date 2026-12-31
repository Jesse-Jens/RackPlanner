import { displayU, type NetworkIndex, type SearchHit, searchDossier } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useDeferredValue, useId, useMemo, useState } from 'react';
import { placeOf, portLabel, roomName } from '../describe.ts';
import { type MessageKey, NAMES, nameOf } from '../i18n.ts';
import { navigate } from '../router.ts';
import { useShows, useStore, useTranslate } from '../store.ts';
import { Dialog } from '../ui.tsx';
import { openRack, viewUrl } from './view.ts';

const SHOWN = 40;
const KIND_NAMES: Record<SearchHit['kind'], MessageKey> = {
  site: 'site',
  room: 'room',
  rack: 'rack',
  device: 'device',
  port: 'port',
  endpoint: 'endpoint',
  cable: 'cable',
  vlan: 'vlan',
};

/** Opens what was found in the view that shows it best. */
function goTo({ kind, id }: SearchHit): void {
  const { select, net } = useStore.getState();
  select({ kind, id });
  if (kind === 'rack') {
    openRack(id);
    return;
  }
  if (kind === 'site' || kind === 'room') {
    navigate(viewUrl('map'));
    return;
  }
  if (kind === 'vlan') {
    navigate(viewUrl('vlans'));
    return;
  }
  // The path of an endpoint or cable may not touch a rack at all.
  const { highlight } = useStore.getState();
  const inRack =
    kind === 'device' || [...(highlight?.portIds ?? [])].some((portId) => net?.ports.get(portId)?.deviceId);
  if (inRack) openRack(null, { view: 'selection' });
  else navigate(viewUrl(kind === 'cable' ? 'cables' : 'endpoints'));
}

function useHitText(net: NetworkIndex, dossier: Dossier) {
  const language = useStore((s) => s.language);
  return ({ kind, id }: SearchHit): { name: string; where: string } => {
    const rackName = (rackId: string | undefined) => net.racks.get(rackId ?? '')?.name ?? '';
    switch (kind) {
      case 'device': {
        const device = net.devices.get(id);
        const rack = net.racks.get(device?.rackId ?? '');
        const u = rack && device?.positionU ? `, U${displayU(rack, device.positionU)}` : '';
        return { name: device?.name ?? '', where: `${rack?.name ?? ''}${u}` };
      }
      case 'port': {
        const device = net.devices.get(net.ports.get(id)?.deviceId ?? '');
        return { name: portLabel(net, id), where: rackName(device?.rackId) };
      }
      case 'endpoint': {
        const endpoint = net.endpoints.get(id);
        const where = [
          endpoint && nameOf(NAMES.endpointKind, endpoint.kind, language),
          roomName(dossier, endpoint?.roomId ?? null),
        ];
        return { name: endpoint?.name ?? '', where: where.filter(Boolean).join(', ') };
      }
      case 'cable': {
        const ends = (net.endsByCable.get(id) ?? []).map((e) => placeOf(net, dossier, e.portId));
        return { name: net.cables.get(id)?.label ?? '', where: ends.join(' → ') };
      }
      case 'rack': {
        const row = dossier.rackRows.find((r) => r.id === net.racks.get(id)?.rowId);
        return { name: rackName(id), where: roomName(dossier, row?.roomId ?? null) ?? '' };
      }
      case 'vlan': {
        const vlan = dossier.vlans.find((v) => v.id === id);
        return { name: `${vlan?.vid} ${vlan?.name}`, where: vlan?.subnet ?? '' };
      }
      default: {
        const place = (kind === 'site' ? dossier.sites : dossier.rooms).find((p) => p.id === id);
        const site = place && 'siteId' in place ? dossier.sites.find((s) => s.id === place.siteId) : null;
        return { name: place?.name ?? '', where: site?.name ?? '' };
      }
    }
  };
}

/** One search box over everything in the drawing. */
export function SearchDialog(props: { net: NetworkIndex; dossier: Dossier; onClose: () => void }) {
  const { net, dossier, onClose } = props;
  const t = useTranslate();
  const { internal } = useShows();
  const textOf = useHitText(net, dossier);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wanted = useDeferredValue(query);
  const find = (text: string) => searchDossier(net, dossier, text);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `find` only depends on the drawing
  const hits = useMemo(() => find(wanted), [net, dossier, wanted]);
  const shown = hits.slice(0, SHOWN);
  const open = (hit: SearchHit | undefined) => {
    if (!hit) return;
    onClose();
    goTo(hit);
  };
  return (
    <Dialog title={t('search')} wide onClose={onClose}>
      <input
        type="search"
        role="combobox"
        aria-label={t('search')}
        aria-expanded={shown.length > 0}
        aria-controls={listId}
        aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
        placeholder={t(internal ? 'searchHint' : 'searchHintView')}
        value={query}
        data-focus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          // Somebody who types fast presses Enter before the list has caught up.
          if (e.key === 'Enter') return open((wanted === query ? shown : find(query))[active]);
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
          if (step === 0 || shown.length === 0) return;
          e.preventDefault();
          const next = (active + step + shown.length) % shown.length;
          setActive(next);
          document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
        }}
      />
      <p role="status" className="hint">
        {wanted.trim() === ''
          ? t(internal ? 'searchExamples' : 'searchExamplesView')
          : hits.length === 0
            ? t('nothingFound')
            : t('hitCount', { n: hits.length })}
      </p>
      <div role="listbox" id={listId} aria-label={t('search')} className="hits">
        {shown.map((hit, i) => {
          const { name, where } = textOf(hit);
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled by the search box
            <div
              key={`${hit.kind}|${hit.id}`}
              id={`${listId}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              onClick={() => open(hit)}
            >
              <span className="tag">{t(KIND_NAMES[hit.kind])}</span>
              <strong>{name}</strong>
              {hit.via && <span className="mono">{hit.via}</span>}
              <span className="hint">{where}</span>
            </div>
          );
        })}
      </div>
      {hits.length > shown.length && <p className="hint">{t('moreHits')}</p>}
    </Dialog>
  );
}
