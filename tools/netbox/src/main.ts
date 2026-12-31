import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LibraryModel, LibraryModule } from '@rackplanner/schema';
import { parse } from 'yaml';
import config from '../config.json' with { type: 'json' };
import { convertDevice, convertModule, type Skipped } from './convert.ts';
import { applyKnown, missingKnown } from './known.ts';
import type { DeviceType, ModuleType } from './source.ts';

/**
 * Converts the NetBox device type library into models for RackPlanner. Only runs when a developer asks
 * for it; the application itself never fetches anything. Usage: pnpm netbox [folder with a checkout]
 */
const here = import.meta.dirname;
const output = resolve(here, '../../../packages/library/data');
const checkout = resolve(process.argv[2] ?? join(here, '../.cache/devicetype-library'));

function git(...args: string[]): string {
  return execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
}

/** Fetches just the pinned commit and just the folders that are used. The photos are never downloaded. */
function fetchSource(): void {
  if (!existsSync(join(checkout, '.git'))) {
    mkdirSync(checkout, { recursive: true });
    git('init', '--quiet');
    git('remote', 'add', 'origin', config.repository);
  }
  const folders = config.vendors.flatMap((v) => [`/device-types/${v}/`, `/module-types/${v}/`]);
  git('sparse-checkout', 'set', '--no-cone', '/LICENSE.txt', ...folders);
  git('fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', config.commit);
  git('checkout', '--quiet', config.commit);
}

if (process.argv[2] === undefined) fetchSource();
if (git('rev-parse', 'HEAD') !== config.commit) {
  throw new Error(`The checkout in ${checkout} is not at commit ${config.commit}.`);
}

function read<T>(kind: 'device-types' | 'module-types', vendor: string): [file: string, source: T][] {
  const folder = join(checkout, kind, vendor);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => /\.ya?ml$/.test(name))
    .toSorted()
    .map((name) => [`${kind}/${vendor}/${name}`, parse(readFileSync(join(folder, name), 'utf8')) as T]);
}

/** One record per line, so a new commit of the source gives a readable difference. */
const lines = (records: readonly unknown[]) =>
  records.length === 0 ? '[]\n' : `[\n${records.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;

const skipped: Record<Skipped, string[]> = {
  child: [],
  no_wired_use: [],
  height: [],
  does_not_fit: [],
  invalid: [],
};
const known = new Set<string>();
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
let devices = 0;
let modules = 0;
for (const vendor of config.vendors) {
  const models: LibraryModel[] = [];
  for (const [file, source] of read<DeviceType>('device-types', vendor)) {
    const result = convertDevice(source, `NetBox devicetype-library ${config.commit.slice(0, 12)}, ${file}`);
    if (typeof result === 'string') skipped[result].push(file);
    else models.push(applyKnown(result, known));
  }
  const parts = read<ModuleType>('module-types', vendor).flatMap(([, source]): LibraryModule[] => {
    const module = convertModule(source);
    return module ? [module] : [];
  });
  const unique = [...new Map(parts.map((m) => [m.id, m])).values()];
  const name = vendor.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  writeFileSync(join(output, `${name}.models.json`), lines(models));
  if (unique.length > 0) writeFileSync(join(output, `${name}.modules.json`), lines(unique));
  devices += models.length;
  modules += unique.length;
}
if (missingKnown(known).length > 0) throw new Error(`Not in the source: ${missingKnown(known).join(', ')}`);
console.log(`${devices} models and ${modules} modules written.`);
for (const [reason, files] of Object.entries(skipped)) {
  console.log(`Skipped, ${reason}: ${files.length}`);
  if (process.argv.includes('--verbose')) for (const file of files) console.log(`  ${file}`);
}
