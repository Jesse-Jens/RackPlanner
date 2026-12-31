import { eq } from 'drizzle-orm';
import { Accounts } from '../auth/accounts.ts';
import { SYSTEM } from '../db/audit.ts';
import type { Db } from '../db/client.ts';
import { listCustomers } from '../db/customers.ts';
import { insertDesign } from '../db/designs.ts';
import { insertDossier } from '../db/drawing-store.ts';
import * as t from '../db/schema.ts';
import { Events } from '../events.ts';
import { demoCustomers } from './index.ts';

/** Adds the made-up customers. Only to an empty installation, so they never get between real ones. */
export function addDemo(db: Db): boolean {
  if (listCustomers(db).length > 0) return false;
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
  return true;
}
