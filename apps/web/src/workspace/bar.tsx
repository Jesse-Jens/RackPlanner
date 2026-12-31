import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { byName } from '../describe.ts';
import type { MessageKey } from '../i18n.ts';
import { navigate, useQuery } from '../router.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { SearchDialog } from './SearchDialog.tsx';
import { ShortcutsDialog } from './shortcuts.tsx';
import { openRack, type View, viewUrl } from './view.ts';

/** Parts of the bar above a drawing that staff and customers both have. */

export const VIEW_NAMES: Record<View, MessageKey> = {
  map: 'overview',
  rack: 'rack',
  cables: 'connections',
  endpoints: 'endpoints',
  vlans: 'vlans',
  checks: 'checks',
  entry: 'entry',
  design: 'design',
};

/** Keeps the shown rack and the address the same, whichever of the two changes. */
export function useRackInAddress() {
  const wanted = new URLSearchParams(useQuery()).get('rack');
  const { rackId, showRack } = useStore(useShallow(({ rackId, showRack }) => ({ rackId, showRack })));
  useEffect(() => {
    if (wanted) showRack(wanted);
  }, [wanted, showRack]);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (!rackId || query.get('rack') === rackId || !query.has('view')) return;
    query.set('rack', rackId);
    navigate(`${window.location.pathname}?${query}`, { replace: true });
  }, [rackId]);
}

export function RackSwitcher({ dossier }: { dossier: Dossier }) {
  const t = useTranslate();
  const rackId = useStore((s) => s.rackId);
  if (dossier.racks.length === 0) return null;
  const groups = dossier.sites.toSorted(byName).flatMap((site) =>
    dossier.rooms
      .filter((room) => room.siteId === site.id)
      .toSorted(byName)
      .map((room) => {
        const rows = new Set(dossier.rackRows.filter((r) => r.roomId === room.id).map((r) => r.id));
        return {
          room,
          name: dossier.sites.length > 1 ? `${site.name} · ${room.name}` : room.name,
          racks: dossier.racks.filter((r) => rows.has(r.rowId)).toSorted(byName),
        };
      })
      .filter((g) => g.racks.length > 0),
  );
  return (
    <label>
      <span className="visually-hidden">{t('chooseRack')}</span>
      <select
        value={rackId ?? ''}
        onChange={(e) => {
          const { draft, select } = useStore.getState();
          // A cable that is being connected may well end in the other rack.
          if (!draft) select(null);
          openRack(e.target.value);
        }}
      >
        {groups.map((group) => (
          <optgroup key={group.room.id} label={group.name}>
            {group.racks.map((rack) => (
              <option key={rack.id} value={rack.id}>
                {rack.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

export function Sections(props: {
  shown: readonly View[];
  view: View;
  /** Other names for some of them. */
  names?: Partial<Record<View, MessageKey>>;
}) {
  const { shown, view, names } = props;
  const t = useTranslate();
  const list = useRef<HTMLElement>(null);
  // On a phone the sections are one row that scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open section is marked in the page
  useEffect(() => {
    const open = list.current?.querySelector('[aria-current]');
    open?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view]);
  return (
    <nav aria-label={t('sections')} ref={list}>
      {shown.map((v, i) => (
        <Link key={v} to={viewUrl(v)} current={view === v} shortcut={String(i + 1)}>
          {t(names?.[v] ?? VIEW_NAMES[v])}
        </Link>
      ))}
    </nav>
  );
}

export function SearchButton({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="search-button"
        aria-keyshortcuts="/ Control+K"
        onClick={() => setOpen(true)}
      >
        {t('search')} <kbd>/</kbd>
      </button>
      {open && <SearchDialog net={net} dossier={dossier} onClose={() => setOpen(false)} />}
    </>
  );
}

export function ShortcutsButton() {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="icon wide-only"
        aria-label={t('shortcuts')}
        title={t('shortcuts')}
        aria-keyshortcuts="?"
        onClick={() => setOpen(true)}
      >
        ?
      </button>
      {open && <ShortcutsDialog onClose={() => setOpen(false)} />}
    </>
  );
}
