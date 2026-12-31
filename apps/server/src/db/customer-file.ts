import type { SolvedFinding } from '@rackplanner/core';
import type { Dossier, SessionUser } from '@rackplanner/schema';
import { eq, inArray } from 'drizzle-orm';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { baseOf, contents, insertDesign } from './designs.ts';
import { DrawingStore, insertDrawing } from './drawing-store.ts';
import * as t from './schema.ts';

/** A complete customer, on its way to or from a file. `export/archive.ts` makes and checks that file. */

export interface DrawingFile {
  dossier: Dossier;
  /** For a design: the current drawing as it was when the design was made. */
  base: Dossier | null;
  solved: SolvedFinding[];
}
type CustomerRow = Omit<typeof t.customers.$inferSelect, 'createdAt' | 'viewPausedAt'>;
export type PhotoRow = typeof t.photos.$inferInsert;
export interface Imported {
  id: string;
  name: string;
  shortCode: string;
}

/** A drawing that the database refuses; `file` says which one. */
export class Unusable extends Error {
  readonly file: string | null;
  constructor(file: string | null) {
    super('This drawing cannot be stored.');
    this.file = file;
  }
}

/** Null when the customer does not exist. */
export const readCustomerFile = (db: Db, customerId: string) =>
  db.transaction(() => {
    const row = db.select().from(t.customers).where(eq(t.customers.id, customerId)).get();
    if (!row) return null;
    const { createdAt: _, viewPausedAt: __, ...customer } = row;
    const drawings = db.select().from(t.drawings).where(eq(t.drawings.customerId, customerId)).all();
    return {
      customer: customer satisfies CustomerRow,
      drawings: drawings.map(
        (drawing): DrawingFile => ({
          dossier: contents(db, drawing),
          base: baseOf(db, drawing),
          solved: DrawingStore.open(db, customerId, drawing.id)?.solved(100_000) ?? [],
        }),
      ),
      photos: db.select().from(t.photos).where(eq(t.photos.customerId, customerId)).all(),
    };
  });

/** Whether this customer or one of these drawings is here already. */
export const isTaken = (db: Db, customerId: string, drawingIds: readonly string[]): boolean =>
  (db.select({ id: t.customers.id }).from(t.customers).where(eq(t.customers.id, customerId)).get() ??
    db
      .select({ id: t.drawings.id })
      .from(t.drawings)
      .where(inArray(t.drawings.id, [...drawingIds]))
      .get()) !== undefined;

/** Stores everything, or nothing. The caller has checked what is in it. */
export function saveCustomerFile(
  db: Db,
  customer: CustomerRow,
  drawings: readonly (readonly [string, DrawingFile])[],
  photos: readonly PhotoRow[],
  actor: SessionUser,
): Imported {
  const store = (): Imported => {
    const { id, name } = customer;
    const shortCode = freeCode(db, customer.shortCode);
    db.insert(t.customers)
      .values({ ...customer, shortCode })
      .run();
    const models = new Set(
      db
        .select({ id: t.deviceModels.id })
        .from(t.deviceModels)
        .all()
        .map((m) => m.id),
    );
    // A device has its own copy of its model, so a model that is not in the library here is no problem.
    const known = (dossier: Dossier): Dossier => ({
      ...dossier,
      devices: dossier.devices.map((d) => (d.modelId && models.has(d.modelId) ? d : { ...d, modelId: null })),
    });
    // What a drawing is based on has to be there first.
    const left = [...drawings];
    const stored = new Set<string>();
    while (left.length > 0) {
      const i = left.findIndex(([, { dossier }]) => {
        const { basedOnId } = dossier.drawing;
        return !basedOnId || stored.has(basedOnId);
      });
      const [next] = left.splice(i, 1);
      if (i < 0 || !next) throw new Unusable(null);
      const [file, { dossier, base, solved }] = next;
      try {
        if (base) insertDesign(db, known(dossier), base);
        else insertDrawing(db, known(dossier));
        const scope = { customerId: id, drawingId: dossier.drawing.id };
        for (const row of solved)
          db.insert(t.solvedFindings)
            .values({ ...row, ...scope })
            .run();
      } catch {
        throw new Unusable(file);
      }
      stored.add(dossier.drawing.id);
    }
    for (const row of photos) db.insert(t.photos).values(row).run();
    writeAudit(db, actor, {
      customerId: id,
      action: 'import',
      objectType: 'customers',
      objectId: id,
      after: { name, shortCode },
    });
    return { id, name, shortCode };
  };
  return db.transaction(store, { behavior: 'immediate' });
}

/** The code of the archive, or that code with a number when it is in use. */
function freeCode(db: Db, wanted: string): string {
  const used = new Set(
    db
      .select({ code: t.customers.shortCode })
      .from(t.customers)
      .all()
      .map((c) => c.code.toLowerCase()),
  );
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : `-${n}`;
    const code = `${wanted.slice(0, 12 - suffix.length)}${suffix}`;
    if (!used.has(code.toLowerCase())) return code;
  }
}
