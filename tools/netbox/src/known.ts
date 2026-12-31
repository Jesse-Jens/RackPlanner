import type { DeviceModelDefinition, LibraryModel, PortBlock } from '@rackplanner/schema';

/**
 * What manufacturers publish about models that are often used, on top of the NetBox data. The pages could
 * not be opened from the build environment: the sizes were read through a search engine that quotes them.
 * The place of the ports was not checked, so all of these stay "approximate".
 */
interface Known {
  /** Page of the manufacturer with the sizes. */
  page?: string;
  widthMm?: number;
  depthMm?: number;
  poeBudgetWatts?: number;
  change?: (blocks: PortBlock[]) => PortBlock[];
}

const KNOWN: Record<string, Known> = {
  'cisco-c1300-24p-4g': {
    page: 'https://www.cisco.com/c/en/us/products/collateral/switches/catalyst-1300-series-switches/nb-06-cat1300-ser-data-sheet-cte-en.html',
    widthMm: 444.3,
    depthMm: 299,
  },
  'mikrotik-crs326-24g-2s-plus-rm': {
    page: 'https://mikrotik.com/product/CRS326-24G-2SplusRM',
    widthMm: 443,
    depthMm: 144,
  },
  'mikrotik-crs328-24p-4s-plus-rm': {
    page: 'https://mikrotik.com/product/crs328_24p_4s_rm',
    widthMm: 443,
    depthMm: 300,
  },
  'tp-link-tl-sg3428mp': {
    page: 'https://www.tp-link.com/us/business-networking/omada-sdn-switch/tl-sg3428mp/v1/',
    widthMm: 440,
    depthMm: 330,
    poeBudgetWatts: 384,
    // The manufacturer lists gigabit slots and power on all copper ports; NetBox says otherwise.
    change: (blocks) =>
      blocks.map((b) => {
        if (b.portType === 'sfp+') return { ...b, portType: 'sfp', speedMbps: 1000 };
        return b.portType === 'rj45' ? { ...b, poeWatts: 30 } : b;
      }),
  },
  'hpe-aruba-6100-24g-poe4-4sfpp': {
    page: 'https://support.hpe.com/hpesc/public/docDisplay?docId=a00110918en_us&docLocale=en_US',
    widthMm: 442,
    depthMm: 268.2,
  },
  'hpe-aruba-6100-48g-poe4-4sfpp': {
    page: 'https://support.hpe.com/hpesc/public/docDisplay?docId=a00110918en_us&docLocale=en_US',
    widthMm: 442,
    depthMm: 304.8,
  },
  // All 24 ports are on one row, according to docs/SPEC.md.
  'ubiquiti-unifi-switch-pro-max-24-poe': { change: (blocks) => oneRow(blocks) },
};

function oneRow(blocks: PortBlock[]): PortBlock[] {
  let x = 34;
  return blocks.map((b): PortBlock => {
    if (b.portType !== 'rj45') return b;
    const { clusterSize: _, ...rest } = b;
    const next: PortBlock = { ...rest, rows: 1, numbering: 'sequential', clusterGapMm: 0, offsetXMm: x };
    x += b.count * 14;
    return next;
  });
}

export function applyKnown(model: LibraryModel, seen: Set<string>): LibraryModel {
  const slug = model.id.replace(/^nb-/, '');
  const known = KNOWN[slug];
  if (!known) return model;
  seen.add(slug);
  const { definition } = model;
  const next: DeviceModelDefinition = {
    ...definition,
    ...(known.widthMm && { widthMm: known.widthMm }),
    ...(known.depthMm && { depthMm: known.depthMm, depthSource: 'reported' as const }),
    power: { ...definition.power, poeBudgetWatts: known.poeBudgetWatts ?? definition.power.poeBudgetWatts },
    blocks: known.change ? known.change(definition.blocks) : definition.blocks,
  };
  return {
    ...model,
    source: known.page ? `${model.source}; sizes quoted from ${known.page}` : model.source,
    definition: next,
  };
}

export const missingKnown = (seen: ReadonlySet<string>) =>
  Object.keys(KNOWN).filter((slug) => !seen.has(slug));
