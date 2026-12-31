import type { Dossier } from '@rackplanner/schema';
import type { Language, MessageKey } from '@rackplanner/text';
import { useState } from 'react';
import { type ApiFailure, download, pathOf } from '../api.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, Problem, SelectField } from '../ui.tsx';

export function downloadProblem(failure: ApiFailure): MessageKey {
  if (failure.error !== 'other') return 'requestFailed';
  return failure.reason === 'too_many_requests' || failure.status === 429
    ? 'tooManyFiles'
    : failure.status === 0
      ? 'loadFailed'
      : 'requestFailed';
}

/**
 * One download at a time, with what went wrong. The server makes files from what it has, so changes of
 * the person themselves have to be there first.
 */
export function useDownload() {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const start = async (path: string, body?: unknown) => {
    setBusy(path);
    setProblem(null);
    const { settle, shows } = useStore.getState();
    if (!shows && !(await settle())) setProblem('notSavedYet');
    else {
      const failure = await download(path, body);
      if (failure) setProblem(downloadProblem(failure));
    }
    setBusy(null);
  };
  return { busy, problem, start };
}

const PDFS = [
  ['documentation', 'documentation', 'documentationText'],
  ['patch', 'patchInstruction', 'patchFileText'],
  ['findings', 'findingsReport', 'findingsFileText'],
] as const satisfies readonly (readonly [string, MessageKey, MessageKey])[];
const TABLES = [
  ['devices', 'devices'],
  ['cables', 'cables'],
  ['ports', 'ports'],
  ['endpoints', 'endpoints'],
  ['materials', 'materials'],
] as const satisfies readonly (readonly [string, MessageKey])[];

/** Every document and list of this drawing. */
export function FilesTab({ dossier }: { dossier: Dossier }) {
  const t = useTranslate();
  const current = useStore((s) => s.language);
  const [language, setLanguage] = useState<Language>(current);
  const [planned, setPlanned] = useState(false);
  const { busy, problem, start } = useDownload();
  const line = (file: string, name: MessageKey, text: MessageKey) => {
    const query = new URLSearchParams({
      language,
      ...(file === 'patch.pdf' && planned && { planned: 'true' }),
    });
    const path = `${pathOf(dossier.drawing)}/export/${file}?${query}`;
    return (
      <li key={file}>
        <div>
          <strong>{t(name)}</strong>
          <small>{t(text)}</small>
          {file === 'patch.pdf' && (
            <Check label={t('patchFileToDo')} checked={planned} onChange={setPlanned} />
          )}
        </div>
        <button
          type="button"
          disabled={busy !== null}
          aria-label={t('downloadNamed', { name: `${t(name)} (${file.split('.').at(-1)?.toUpperCase()})` })}
          onClick={() => void start(path)}
        >
          {t(busy === path ? 'making' : 'download')}
        </button>
      </li>
    );
  };
  return (
    <div className="checks-page files-page">
      <p className="hint">{t('filesHint')}</p>
      <SelectField
        label={t('fileLanguage')}
        value={language}
        options={[
          ['nl', 'Nederlands'],
          ['en', 'English'],
        ]}
        onChange={setLanguage}
      />
      <Problem>{problem && t(problem)}</Problem>
      <section aria-labelledby="files-pdf">
        <h3 id="files-pdf">PDF</h3>
        <ul className="rows">{PDFS.map(([file, name, text]) => line(`${file}.pdf`, name, text))}</ul>
      </section>
      <section aria-labelledby="files-csv">
        <h3 id="files-csv">CSV</h3>
        <ul className="rows">{TABLES.map(([file, name]) => line(`${file}.csv`, name, 'csvText'))}</ul>
      </section>
    </div>
  );
}
