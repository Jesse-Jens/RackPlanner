import {
  ACCENT_CONTRAST,
  BAR_CONTRAST,
  type BackupStatus,
  contrastWithWhite,
  LOGO_MAX_BYTES,
  PHOTO_TYPES,
  type Settings,
  zSettings,
} from '@rackplanner/schema';
import { BACKUP_NAMES, nameOf } from '@rackplanner/text';
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import { request } from '../api.ts';
import { useSession, useSettings } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Check, Field, NumberField, Page, Problem, TextField } from '../ui.tsx';

/** Numbers can be empty while somebody types. */
type Draft = { [K in keyof Settings]: Settings[K] extends number ? number | null : Settings[K] };

/** What holds for the whole installation. Only for administrators. */
export function SettingsPage() {
  const t = useTranslate();
  const saved = useSettings();
  const refresh = useSession((s) => s.refresh);
  const notify = useStore((s) => s.notify);
  const [value, setValue] = useState<Draft>(saved);
  const [failed, setFailed] = useState(false);
  const set = (change: Partial<Draft>) => setValue({ ...value, ...change });
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const result = await request<Settings>('PUT', '/settings', value);
    setFailed(!result.ok);
    if (!result.ok) return;
    await refresh();
    notify('ok', t('saved'));
  };
  return (
    <Page title={t('settings')} intro={t('settingsIntro')}>
      <form className="form settings-form" onSubmit={(event) => void save(event)}>
        <h3 className="field--wide">{t('installationStyle')}</h3>
        <TextField
          label={t('appNameLabel')}
          hint={t('appNameHint')}
          maxLength={60}
          wide
          value={value.appName}
          onChange={(appName) => set({ appName })}
        />
        <ColorField
          label={t('accentColor')}
          standard="#0e5a6b"
          least={ACCENT_CONTRAST}
          value={value.accentColor}
          onChange={(accentColor) => set({ accentColor })}
        />
        <ColorField
          label={t('barColor')}
          standard="#14181d"
          least={BAR_CONTRAST}
          value={value.barColor}
          onChange={(barColor) => set({ barColor })}
        />
        <div className="field--wide stack">
          <Check
            label={t('logoOnWhite')}
            checked={value.logoOnWhite}
            onChange={(logoOnWhite) => set({ logoOnWhite })}
          />
          <p className="hint">{t('logoOnWhiteHint')}</p>
        </div>
        <h3 className="field--wide">{t('limits')}</h3>
        <NumberField
          label={t('powerWarning')}
          unit="%"
          hint={t('powerWarningHint')}
          min={10}
          max={100}
          step={1}
          required
          value={value.powerWarningPercent}
          onChange={(powerWarningPercent) => set({ powerWarningPercent })}
        />
        <NumberField
          label={t('cableSlack')}
          unit="mm"
          hint={t('cableSlackHint')}
          min={0}
          max={5000}
          step={10}
          required
          value={value.cableSlackMm}
          onChange={(cableSlackMm) => set({ cableSlackMm })}
        />
        <NumberField
          label={t('checkInterval')}
          unit={t('months')}
          hint={t('checkIntervalHint')}
          min={1}
          max={120}
          step={1}
          required
          value={value.checkIntervalMonths}
          onChange={(checkIntervalMonths) => set({ checkIntervalMonths })}
        />
        <NumberField
          label={t('backupKeepDays')}
          unit={t('days')}
          hint={t('backupKeepHint')}
          min={1}
          max={3650}
          step={1}
          required
          value={value.backupKeepDays}
          onChange={(backupKeepDays) => set({ backupKeepDays })}
        />
        <Problem>{failed && t('requestFailed')}</Problem>
        <div className="actions field--wide">
          <button type="submit" className="primary" disabled={!zSettings.safeParse(value).success}>
            {t('save')}
          </button>
        </div>
      </form>
      <LogoSection />
      <BackupSection />
    </Page>
  );
}

/** Null is the colour of the application itself, so a later version may change that one. */
function ColorField(props: {
  label: string;
  standard: string;
  /** Contrast with white that is needed to read the text on it. */
  least: number;
  value: string | null;
  onChange: (hex: string | null) => void;
}) {
  const { label, standard, least, value, onChange } = props;
  const t = useTranslate();
  return (
    <div className="stack color-setting">
      <Field label={label}>
        <input type="color" value={value ?? standard} onChange={(e) => onChange(e.target.value)} />
      </Field>
      {value !== null && (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={`${t('standardColor')}: ${label.toLowerCase()}`}
        >
          {t('standardColor')}
        </button>
      )}
      <Problem>{value !== null && contrastWithWhite(value) < least && t('tooLight')}</Problem>
    </div>
  );
}

function LogoSection() {
  const t = useTranslate();
  const logo = useSession((s) => s.info?.brand.logo);
  const refresh = useSession((s) => s.refresh);
  const [problem, setProblem] = useState<'notALogo' | 'requestFailed' | null>(null);
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Otherwise choosing the same file again does nothing.
    event.target.value = '';
    if (!file) return;
    if (file.size > LOGO_MAX_BYTES || !PHOTO_TYPES.some((type) => type === file.type)) {
      return setProblem('notALogo');
    }
    const result = await request('PUT', '/logo', file);
    if (!result.ok)
      return setProblem(
        result.failure.error === 'other' && result.failure.status === 422 ? 'notALogo' : 'requestFailed',
      );
    setProblem(null);
    await refresh();
  };
  const remove = async () => {
    const result = await request('DELETE', '/logo');
    setProblem(result.ok ? null : 'requestFailed');
    if (result.ok) await refresh();
  };
  return (
    <section className="stack settings-section" aria-label={t('logo')}>
      <h3>{t('logo')}</h3>
      <p className="hint">{t('logoHint')}</p>
      <div className="actions">
        <label className="button file-button">
          <input
            type="file"
            className="visually-hidden"
            accept={PHOTO_TYPES.join()}
            onChange={(event) => void choose(event)}
          />
          {t('chooseLogo')}
        </label>
        {logo && (
          <button type="button" className="danger" onClick={() => void remove()}>
            {t('removeLogo')}
          </button>
        )}
      </div>
      <Problem>{problem && t(problem)}</Problem>
    </section>
  );
}

function BackupSection() {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const notify = useStore((s) => s.notify);
  const refresh = useSession((s) => s.refresh);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'backupFailed' | 'loadFailed' | null>(null);
  const load = async () => {
    const result = await request<BackupStatus>('GET', '/backups');
    if (result.ok) setStatus(result.data);
    else setProblem('loadFailed');
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page opens
  useEffect(() => {
    void load();
  }, []);
  const make = async () => {
    setBusy(true);
    setProblem(null);
    const result = await request('POST', '/backups');
    setBusy(false);
    if (result.ok) notify('ok', t('backupDone'));
    else setProblem('backupFailed');
    await load();
    await refresh();
  };
  const at = (date: string) => new Date(date).toLocaleString(language);
  const size = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  return (
    <section className="stack settings-section" aria-label={t('backups')} id="backups">
      <h3>{t('backups')}</h3>
      <p>{t('backupsIntro')}</p>
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => void make()}>
          {t(busy ? 'backupBusy' : 'backupNow')}
        </button>
      </div>
      <Problem>{problem && t(problem)}</Problem>
      {status?.failedAt && !problem && (
        <p className="issue issue--warning">{t('backupFailedAt', { at: at(status.failedAt) })}</p>
      )}
      {status && status.backups.length === 0 && <p>{t('noBackups')}</p>}
      {status && status.backups.length > 0 && (
        <>
          <div className="table-box">
            <table className="list">
              <thead>
                <tr>
                  <th scope="col">{t('backupMade')}</th>
                  <th scope="col">{t('backupReason')}</th>
                  <th scope="col">{t('backupSize')}</th>
                  <th scope="col">{t('photos')}</th>
                  <th scope="col">{t('name')}</th>
                </tr>
              </thead>
              <tbody>
                {status.backups.map((one) => (
                  <tr key={one.name}>
                    <td>{at(one.createdAt)}</td>
                    <td>{nameOf(BACKUP_NAMES, one.reason, language)}</td>
                    <td>{size.format(one.bytes / 1_000_000)} MB</td>
                    <td>{one.photos}</td>
                    <td className="mono">{one.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">{t('restoreHint')}</p>
        </>
      )}
    </section>
  );
}
