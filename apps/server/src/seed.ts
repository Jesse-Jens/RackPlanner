import { join } from 'node:path';
import { LIBRARY } from '@rackplanner/library';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/client.ts';
import { listCustomers } from './db/customers.ts';
import { insertDossier } from './db/drawing-store.ts';
import { syncTemplates } from './db/library.ts';
import { demoRack } from './demo.ts';

const config = loadConfig(process.env);
if (config.mode !== 'development') throw new Error('Demo data is only for development.');

const db = openDatabase(join(config.dataDir, 'rackplanner.db'));
syncTemplates(db, LIBRARY);
if (listCustomers(db).length === 0) {
  insertDossier(db, demoRack());
  console.log('Demo data created.');
} else {
  console.log('Database already has customers; demo data not added.');
}
db.$client.close();
