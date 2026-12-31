import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryModel, LibraryModule } from '@rackplanner/schema';

/**
 * Models that `tools/netbox` made from the NetBox device type library. Only for the server: the web
 * application asks the server for the ones it needs.
 */
const folder = join(import.meta.dirname, '../data');

const read = <T>(ending: string): T[] =>
  readdirSync(folder)
    .filter((name) => name.endsWith(ending))
    .toSorted()
    .flatMap((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as T[]);

export const netboxModels = () => read<LibraryModel>('.models.json');
export const netboxModules = () => read<LibraryModule>('.modules.json');
