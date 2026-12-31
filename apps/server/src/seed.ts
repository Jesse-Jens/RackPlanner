import { databaseIn } from './backup/files.ts';
import { builtIn } from './builtin.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/client.ts';
import { syncLibrary } from './db/library.ts';
import { addDemo } from './demo/add.ts';

/** Fills the database for `pnpm dev` and the browser tests. An installation uses `cli.ts demo`. */
const config = loadConfig(process.env);
if (config.mode !== 'development') throw new Error('Demo data is only for development.');

const db = openDatabase(databaseIn(config.dataDir));
syncLibrary(db, builtIn());
console.log(addDemo(db) ? 'Demo data created.' : 'Database already has customers; demo data not added.');
db.$client.close();
