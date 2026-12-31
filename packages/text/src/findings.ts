import type { Finding } from '@rackplanner/core';
import type { PortMode, VlanPurpose } from '@rackplanner/schema';
import { type Language, type MessageKey, NAMES, nameOf, type Translate } from './names.ts';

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
