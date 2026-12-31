import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useQuery } from '../router.ts';
import { useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { EXPORT_TABS, exportUrl } from '../workspace/view.ts';
import { FilesTab } from './FilesTab.tsx';
import { LabelsTab } from './LabelsTab.tsx';
import { PatchTab } from './PatchTab.tsx';

const TAB_NAMES = { patch: 'patchInstruction', files: 'files', labels: 'labels' } as const;

/** What leaves the application: work for somebody at the racks, files and labels. */
export function ExportView({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const wanted = new URLSearchParams(useQuery()).get('tab');
  const tab = EXPORT_TABS.find((name) => name === wanted) ?? 'patch';
  return (
    <>
      <div className="pane-bar design-bar">
        <nav className="tabs" aria-label={t('export')}>
          {EXPORT_TABS.map((name) => (
            <Link key={name} to={exportUrl(name)} current={tab === name}>
              {t(TAB_NAMES[name])}
            </Link>
          ))}
        </nav>
      </div>
      {tab === 'patch' && <PatchTab net={net} dossier={dossier} />}
      {tab === 'files' && <FilesTab dossier={dossier} />}
      {tab === 'labels' && <LabelsTab net={net} dossier={dossier} />}
    </>
  );
}
