import { isFiltering, type NetworkFilter, type NetworkIndex, NO_FILTER } from '@rackplanner/core';
import type { CableKind, CableStatus, Dossier, TriState } from '@rackplanner/schema';
import { useMemo, useState } from 'react';
import { causeName, vlanText } from '../describe.ts';
import { NAMES, nameOf, optionsOf } from '../i18n.ts';
import { useShows, useStore, useTranslate } from '../store.ts';
import { Check, SelectField } from '../ui.tsx';
import { DeviceSelect } from './DeviceSelect.tsx';

/** What the filter asks for, in words. */
function useFilterText(net: NetworkIndex, dossier: Dossier, filter: NetworkFilter): string {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const vlan = dossier.vlans.find((v) => v.id === filter.vlanId);
  return [
    vlan && `${t('vlan')} ${vlanText(vlan)}`,
    filter.cableKind && nameOf(NAMES.cableKind, filter.cableKind, language),
    filter.status && `${t('status').toLowerCase()} ${nameOf(NAMES.cableStatus, filter.status, language)}`,
    filter.poe && `${t('poe')} ${nameOf(NAMES.triState, filter.poe, language)}`,
    net.devices.get(filter.deviceId ?? '')?.name,
    filter.problems && t('onlyProblems').toLowerCase(),
    filter.outage && t('outageOf', { name: causeName(net, filter.outage) }),
  ]
    .filter(Boolean)
    .join(' + ');
}

/** The filter of chapter 8, the same for the 3D view, the elevation and the table of cables. */
export function FilterBar({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const { language, filter, filtered, highlight, setFilter } = useStore();
  const { internal, showVlans, showPortConfig } = useShows();
  const [open, setOpen] = useState(false);
  const active = isFiltering(filter);
  const text = useFilterText(net, dossier, filter);
  const set = (change: Partial<NetworkFilter>) => setFilter({ ...filter, ...change });
  const any = ['', t('filterAny')] as const;
  /** Only kinds and statuses that occur; the rest would always give nothing. */
  const used = useMemo(
    () => ({
      kinds: new Set(dossier.cables.map((c) => c.kind)),
      statuses: new Set(dossier.cables.map((c) => c.status)),
    }),
    [dossier.cables],
  );
  const empty = filtered && filtered.cableIds.size + filtered.portIds.size + filtered.deviceIds.size === 0;
  return (
    <div className="filter-bar">
      <div className="filter-line">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t('filterNetwork')}
        </button>
        {active && (
          <>
            <span role="status">
              <strong>{text}</strong>{' '}
              {empty
                ? t('filterNothing')
                : t('filterMatches', {
                    cables: filtered?.cableIds.size ?? 0,
                    ports: filtered?.portIds.size ?? 0,
                  })}
              {highlight !== filtered && <small> {t('filterBehind')}</small>}
            </span>
            <button type="button" onClick={() => setFilter(NO_FILTER)}>
              {t('filterClear')}
            </button>
          </>
        )}
      </div>
      {open && (
        <fieldset className="filter-fields" aria-label={t('filterNetwork')}>
          {showVlans && (
            <SelectField
              label={t('vlan')}
              value={filter.vlanId ?? ''}
              options={[
                any,
                ...dossier.vlans.toSorted((a, b) => a.vid - b.vid).map((v) => [v.id, vlanText(v)] as const),
              ]}
              onChange={(id) => set({ vlanId: id || null })}
            />
          )}
          <SelectField<CableKind | ''>
            label={t('kind')}
            value={filter.cableKind ?? ''}
            options={[any, ...optionsOf(NAMES.cableKind, language).filter(([k]) => used.kinds.has(k))]}
            onChange={(kind) => set({ cableKind: kind || null })}
          />
          <SelectField<CableStatus | ''>
            label={t('status')}
            value={filter.status ?? ''}
            options={[any, ...optionsOf(NAMES.cableStatus, language).filter(([k]) => used.statuses.has(k))]}
            onChange={(status) => set({ status: status || null })}
          />
          {showPortConfig && (
            <SelectField<TriState | ''>
              label={t('poe')}
              value={filter.poe ?? ''}
              options={[any, ...optionsOf(NAMES.triState, language)]}
              onChange={(poe) => set({ poe: poe || null })}
            />
          )}
          <DeviceSelect
            net={net}
            dossier={dossier}
            label={t('device')}
            value={filter.deviceId ?? ''}
            none={t('filterAny')}
            include={() => true}
            onChange={(id) => set({ deviceId: id || null })}
          />
          {internal && (
            <Check
              label={t('onlyProblems')}
              checked={filter.problems}
              onChange={(problems) => set({ problems })}
            />
          )}
        </fieldset>
      )}
    </div>
  );
}
