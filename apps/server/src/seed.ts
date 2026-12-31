import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Accounts } from './auth/accounts.ts';
import { builtIn } from './builtin.ts';
import { loadConfig } from './config.ts';
import { SYSTEM } from './db/audit.ts';
import { openDatabase } from './db/client.ts';
import { listCustomers } from './db/customers.ts';
import { insertDesign } from './db/designs.ts';
import { insertDossier } from './db/drawing-store.ts';
import { syncLibrary } from './db/library.ts';
import * as t from './db/schema.ts';
import { demoCustomers } from './demo/index.ts';
import { Events } from './events.ts';

const config = loadConfig(process.env);
if (config.mode !== 'development') throw new Error('Demo data is only for development.');

const db = openDatabase(join(config.dataDir, 'rackplanner.db'));
syncLibrary(db, builtIn());
if (listCustomers(db).length === 0) {
  const accounts = new Accounts(db, new Events());
  for (const { dossier, designs, internalNotes, account } of demoCustomers()) {
    const { id } = dossier.customer;
    dossier.drawing.changedAt = new Date().toISOString();
    insertDossier(db, dossier);
    for (const design of designs) {
      design.drawing.changedAt = dossier.drawing.changedAt;
      design.drawing.sharedAt = dossier.drawing.changedAt;
      insertDesign(db, design, dossier);
    }
    db.update(t.customers).set({ internalNotes }).where(eq(t.customers.id, id)).run();
    accounts.create({ ...account, role: 'customer', customerIds: [id] }, SYSTEM);
  }
  console.log('Demo data created.');
} else {
  console.log('Database already has customers; demo data not added.');
}
db.$client.close();
