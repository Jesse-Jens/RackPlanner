import type { Settings } from '@rackplanner/schema';
import { useState } from 'react';
import { request } from '../api.ts';
import { useSession, useSettings } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { NumberField, Page, Problem } from '../ui.tsx';

/** What holds for the whole installation. Only for administrators. */
export function SettingsPage() {
  const t = useTranslate();
  const saved = useSettings();
  const refresh = useSession((s) => s.refresh);
  const notify = useStore((s) => s.notify);
  const [value, setValue] = useState<{ [K in keyof Settings]: number | null }>(saved);
  const [failed, setFailed] = useState(false);
  const save = async (event: React.FormEvent) => {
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
        <NumberField
          label={t('powerWarning')}
          unit="%"
          hint={t('powerWarningHint')}
          min={10}
          max={100}
          step={1}
          required
          value={value.powerWarningPercent}
          onChange={(powerWarningPercent) => setValue({ ...value, powerWarningPercent })}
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
          onChange={(cableSlackMm) => setValue({ ...value, cableSlackMm })}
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
          onChange={(checkIntervalMonths) => setValue({ ...value, checkIntervalMonths })}
        />
        <Problem>{failed && t('requestFailed')}</Problem>
        <div className="actions field--wide">
          <button type="submit" className="primary">
            {t('save')}
          </button>
        </div>
      </form>
    </Page>
  );
}
