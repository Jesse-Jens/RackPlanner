import type { Place } from '@rackplanner/core';
import { useState } from 'react';
import { useStore, useTranslate } from '../store.ts';

/** Buttons that select what they name, so the panel shows it. A long list starts short. */
export function Places({ places, short = 8 }: { places: readonly Place[]; short?: number }) {
  const t = useTranslate();
  const select = useStore((s) => s.select);
  const [all, setAll] = useState(false);
  const shown = all ? places : places.slice(0, short);
  return (
    <ul className="chips">
      {shown.map(({ kind, id, name }) => (
        <li key={`${kind}|${id}`}>
          <button type="button" className="place" onClick={() => select({ kind, id })}>
            {name}
          </button>
        </li>
      ))}
      {places.length > shown.length && (
        <li>
          <button type="button" className="place" onClick={() => setAll(true)}>
            {t('moreCount', { n: places.length - shown.length })}
          </button>
        </li>
      )}
    </ul>
  );
}
