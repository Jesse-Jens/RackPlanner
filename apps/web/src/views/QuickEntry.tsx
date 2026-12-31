import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useQuery } from '../router.ts';
import { useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { viewUrl } from '../workspace/view.ts';
import { BulkPatch } from './BulkPatch.tsx';
import { EntryTable } from './EntryTable.tsx';

const TABS = ['table', 'patch'] as const;

/** The two ways to record many connections at once. */
export function QuickEntry({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const wanted = new URLSearchParams(useQuery()).get('tab');
  const tab = TABS.find((name) => name === wanted) ?? 'table';
  return (
    <>
      <nav className="pane-bar tabs" aria-label={t('entry')}>
        {TABS.map((name) => (
          <Link key={name} to={`${viewUrl('entry')}&tab=${name}`} current={tab === name}>
            {t(name === 'table' ? 'entryTable' : 'bulkPatch')}
          </Link>
        ))}
      </nav>
      {tab === 'table' ? (
        <EntryTable net={net} dossier={dossier} />
      ) : (
        <BulkPatch net={net} dossier={dossier} />
      )}
    </>
  );
}
