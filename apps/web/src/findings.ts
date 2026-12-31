import {
  checkDossier,
  type Finding,
  type JudgedFinding,
  judgeFindings,
  type NetworkIndex,
} from '@rackplanner/core';
import type { Dossier, PortMode, VlanPurpose } from '@rackplanner/schema';
import { type Language, type MessageKey, NAMES, nameOf, type Translate } from './i18n.ts';
import { settingsNow } from './session.ts';

/** The checks on what is open now. Several screens ask for them, so they run once per version. */
const cache = new WeakMap<Dossier, { limit: number; findings: JudgedFinding[] }>();

export function findingsOf(net: NetworkIndex, dossier: Dossier): JudgedFinding[] {
  const settings = settingsNow();
  const limit = settings.powerWarningPercent;
  const known = cache.get(dossier);
  if (known?.limit === limit) return known.findings;
  const findings = judgeFindings(checkDossier(net, dossier, settings), dossier);
  cache.set(dossier, { limit, findings });
  return findings;
}

export const openFindings = (net: NetworkIndex, dossier: Dossier) =>
  findingsOf(net, dossier).filter((f) => !f.acceptance && f.severity !== 'unverifiable');

/** What is the matter, and what it means or what to do about it. */
export function findingText(
  finding: Finding,
  t: Translate,
  language: Language,
): { title: string; advice: string } {
  const { code, severity, values } = finding;
  if (code === 'placement') {
    const issue = t(`issue_${values.issue}` as MessageKey, {
      ...values,
      names: values.names || t('model').toLowerCase(),
    });
    return {
      title: `${values.device}: ${issue}`,
      advice: t(severity === 'unverifiable' ? 'advice_placement_unknown' : 'advice_placement'),
    };
  }
  if (code === 'connection') {
    return {
      title: `${values.cable}: ${t(`connection_${values.issue}` as MessageKey, values)}`,
      advice: t(severity === 'unverifiable' ? 'advice_connection_unknown' : 'advice_connection'),
    };
  }
  const named = {
    ...values,
    n: values.n ?? finding.places.length,
    ...(values.mode && { mode: nameOf(NAMES.portMode, values.mode as PortMode, language) }),
    ...(values.purpose && {
      purpose: nameOf(NAMES.vlanPurpose, values.purpose as VlanPurpose, language).toLowerCase(),
    }),
  };
  const advice = [
    code === 'power_load'
      ? t(values.basis === 'measured' ? 'advice_power_load_measured' : 'advice_power_load', named)
      : t(`advice_${code}`, named),
  ];
  if (code === 'trunk_vlans') {
    for (const [side, only] of [
      [values.a, values.onlyA],
      [values.b, values.onlyB],
    ]) {
      if (only)
        advice.push(t('onlyOnSide', { side: side ?? '', vlans: only === '*' ? t('allVlans') : only }));
    }
  }
  return { title: t(`finding_${code}`, named), advice: advice.join(' ') };
}
