import type { LibraryModule, ModelSummary, ModuleKind } from '@rackplanner/schema';
import { isVertical } from './layout.ts';

/** Finding models and modules in a library of thousands. */

const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
/** "CRS326-24G" is also found as "crs326 24g" and "crs32624g". */
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export function matchesText(text: string, query: string): boolean {
  const lower = text.toLowerCase();
  const bare = plain(text);
  return wordsOf(query).every((w) => lower.includes(w) || (plain(w) !== '' && bare.includes(plain(w))));
}

export const modelText = (m: Pick<ModelSummary, 'vendor' | 'model' | 'partNumber'>) =>
  [m.vendor, m.model, m.partNumber].filter(Boolean).join(' ');

const ORIGIN_ORDER = { own: 0, template: 1, netbox: 2 } as const;

/** Own models first, then the templates, then the models of others. */
export function sortModels(models: readonly ModelSummary[]): ModelSummary[] {
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  return models.toSorted(
    (a, b) => ORIGIN_ORDER[a.origin] - ORIGIN_ORDER[b.origin] || collator.compare(modelText(a), modelText(b)),
  );
}

/** Where a model can go: between the rails, on a shelf or upright beside the rear rails. */
export type Fitting = 'rails' | 'shelf' | 'upright';
export function fittingsOf(
  model: Pick<ModelSummary, 'uHeight' | 'heightMm' | 'widthMm' | 'ears'>,
): Fitting[] {
  if (isVertical(model)) return ['upright'];
  return model.ears ? ['rails'] : ['shelf', 'rails'];
}

/**
 * Modules for one slot. Those with a number in their name that is also in the name of the device come
 * first, because manufacturers do not publish which ones fit in a form that can be checked.
 */
export function modulesFor(
  modules: readonly LibraryModule[],
  kind: ModuleKind | undefined,
  device: Pick<ModelSummary, 'model' | 'partNumber'>,
): { module: LibraryModule; likely: boolean }[] {
  const series = `${device.model} ${device.partNumber ?? ''}`.match(/\d{3,}/g) ?? [];
  return modules
    .filter((m) => !kind || kind === 'other' || m.definition.kind === kind)
    .map((module) => {
      const name = `${module.definition.model} ${module.definition.partNumber ?? ''}`;
      return { module, likely: series.some((n) => name.includes(n)) };
    })
    .toSorted(
      (a, b) =>
        Number(b.likely) - Number(a.likely) ||
        Number(a.module.origin === 'netbox') - Number(b.module.origin === 'netbox') ||
        a.module.definition.model.localeCompare(b.module.definition.model, 'en', { numeric: true }),
    );
}
