import { checkDossier, type JudgedFinding, judgeFindings, type NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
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
