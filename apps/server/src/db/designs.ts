import { randomUUIDv7 } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { copyDossier } from '@rackplanner/core';
import type {
  CarryOut,
  DesignContext,
  Dossier,
  Drawing,
  SessionUser,
  UpdateDrawing,
} from '@rackplanner/schema';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { DrawingStore, insertDrawing } from './drawing-store.ts';
import * as t from './schema.ts';

/** Designs: copies of the current drawing that can take its place one day. */

type Failure = { ok: false; error: 'not_found' | 'not_a_design' | 'changed' | 'base_changed' };
type Result<T = object> = ({ ok: true } & T) | Failure;

const failed = (error: Failure['error']): Failure => ({ ok: false, error });
/** Take the write lock at once: what was read must still be true while writing. */
const immediate = { behavior: 'immediate' } as const;

const scope = (customerId: string, drawingId: string) =>
  and(eq(t.drawings.customerId, customerId), eq(t.drawings.id, drawingId));

const find = (db: Db, customerId: string, drawingId: string): Drawing | undefined =>
  db.select().from(t.drawings).where(scope(customerId, drawingId)).get();

export function current(db: Db, customerId: string): Drawing | undefined {
  const isCurrent = and(eq(t.drawings.kind, 'existing'), isNull(t.drawings.archivedAt));
  return db
    .select()
    .from(t.drawings)
    .where(and(eq(t.drawings.customerId, customerId), isCurrent))
    .get();
}

/** Where the rack is now that a QR code was made for, by the id of its first record. */
export function findRack(
  db: Db,
  firstId: string,
): { customerId: string; drawingId: string; rackId: string } | null {
  const { racks, drawings } = t;
  const isCurrent = and(eq(drawings.kind, 'existing'), isNull(drawings.archivedAt));
  const found = db
    .select({ customerId: racks.customerId, drawingId: racks.drawingId, rackId: racks.id })
    .from(racks)
    .innerJoin(drawings, eq(drawings.id, racks.drawingId))
    .where(and(isCurrent, sql`coalesce(${racks.originId}, ${racks.id}) = ${firstId}`))
    .get();
  return found ?? null;
}

export function contents(db: Db, { customerId, id }: Drawing): Dossier {
  const dossier = DrawingStore.open(db, customerId, id)?.dossier();
  if (!dossier) throw new Error(`Drawing ${id} disappeared`);
  return dossier;
}

/** Stores a design together with the drawing it was made from. */
export function insertDesign(db: Db, design: Dossier, base: Dossier): void {
  const { customerId, id: drawingId } = design.drawing;
  db.transaction(() => {
    insertDrawing(db, design);
    db.insert(t.designBases)
      .values({ customerId, drawingId, dossier: gzipSync(JSON.stringify(base)) })
      .run();
  });
}

export function baseOf(db: Db, { customerId, id }: Drawing): Dossier | null {
  const mine = and(eq(t.designBases.customerId, customerId), eq(t.designBases.drawingId, id));
  const packed = db.select().from(t.designBases).where(mine).get()?.dossier;
  return packed ? (JSON.parse(gunzipSync(packed).toString()) as Dossier) : null;
}

/** Makes a design out of the current drawing. */
export function createDesign(
  db: Db,
  customerId: string,
  name: string,
  actor: SessionUser,
): Result<{ id: string }> {
  return db.transaction((): Result<{ id: string }> => {
    const from = current(db, customerId);
    if (!from) return failed('not_found');
    const base = contents(db, from);
    const id = randomUUIDv7();
    const design: Drawing = {
      id,
      customerId,
      name,
      kind: 'design',
      basedOnId: from.id,
      basedOnRevision: from.revision,
      archivedAt: null,
      sharedAt: null,
      revision: 0,
      changedAt: new Date().toISOString(),
    };
    insertDesign(db, copyDossier(base, design, randomUUIDv7), base);
    writeAudit(db, actor, {
      customerId,
      action: 'insert',
      objectType: 'drawings',
      objectId: id,
      after: { name, kind: 'design', basedOn: from.name },
    });
    return { ok: true, id };
  }, immediate);
}

/**
 * Renames a drawing, puts a design in the archive or takes it out again, and shares it with the customer.
 * What goes into the archive is not shared any more; coming back does not change that.
 */
export function updateDrawing(
  db: Db,
  customerId: string,
  drawingId: string,
  { name, archived, shared }: UpdateDrawing,
  actor: SessionUser,
): Result {
  return db.transaction((): Result => {
    const drawing = find(db, customerId, drawingId);
    if (!drawing) return failed('not_found');
    const forDesigns = archived !== undefined || shared !== undefined;
    if (forDesigns && drawing.kind !== 'design') return failed('not_a_design');
    const isArchived = drawing.archivedAt !== null;
    if (shared && (archived ?? isArchived)) return failed('not_a_design');
    const isShared = drawing.sharedAt !== null;
    const share = archived ? false : (shared ?? isShared);
    const at = new Date().toISOString();
    const set = {
      ...(name !== undefined && name !== drawing.name && { name }),
      ...(archived !== undefined && archived !== isArchived && { archivedAt: archived ? at : null }),
      ...(share !== isShared && { sharedAt: share ? at : null }),
    };
    if (Object.keys(set).length === 0) return { ok: true };
    db.update(t.drawings).set(set).where(scope(customerId, drawingId)).run();
    writeAudit(db, actor, {
      customerId,
      action: 'update',
      objectType: 'drawings',
      objectId: drawingId,
      before: {
        name: drawing.name,
        ...('archivedAt' in set && { archivedAt: drawing.archivedAt }),
        ...('sharedAt' in set && { sharedAt: drawing.sharedAt }),
      },
      after: { name: drawing.name, ...set },
    });
    return { ok: true };
  }, immediate);
}

const isCopyOf = (design: Drawing, { id, revision }: Drawing) =>
  design.basedOnId === id && design.basedOnRevision === revision;

/** What a design has to be compared with. */
export function designContext(db: Db, customerId: string, drawingId: string): Result<DesignContext> {
  return db.transaction((): Result<DesignContext> => {
    const design = find(db, customerId, drawingId);
    if (!design) return failed('not_found');
    const existing = current(db, customerId);
    if (design.kind !== 'design' || !existing) return failed('not_a_design');
    const base = isCopyOf(design, existing) ? null : baseOf(db, design);
    return { ok: true, existing: contents(db, existing), base };
  });
}

/**
 * The design was built: it becomes the current drawing, and the old one goes to the archive. Nothing is
 * merged. Whatever changed in the current drawing after the design was made has to be seen first.
 */
export function carryOut(
  db: Db,
  customerId: string,
  drawingId: string,
  seen: CarryOut,
  actor: SessionUser,
): Result {
  return db.transaction((): Result => {
    const design = find(db, customerId, drawingId);
    if (!design) return failed('not_found');
    const existing = current(db, customerId);
    if (design.kind !== 'design' || design.archivedAt || !existing) return failed('not_a_design');
    const same =
      seen.designRevision === design.revision &&
      seen.existingId === existing.id &&
      seen.existingRevision === existing.revision;
    if (!same) return failed('changed');
    if (!seen.changesSeen && !isCopyOf(design, existing)) return failed('base_changed');

    const at = new Date().toISOString();
    db.update(t.drawings).set({ archivedAt: at }).where(scope(customerId, existing.id)).run();
    db.update(t.drawings)
      .set({ kind: 'existing', basedOnRevision: null, revision: design.revision + 1, changedAt: at })
      .where(scope(customerId, drawingId))
      .run();
    // When a rack was last looked at says something about the rack itself, not about the design.
    db.run(sql`
      update racks set (last_checked_at, last_checked_by) = (
        select old.last_checked_at, old.last_checked_by from racks old
        where old.customer_id = racks.customer_id and old.drawing_id = ${existing.id}
          and coalesce(old.origin_id, old.id) = racks.origin_id)
      where customer_id = ${customerId} and drawing_id = ${drawingId}`);
    if (seen.connectPlanned) {
      const mine = and(eq(t.cables.customerId, customerId), eq(t.cables.drawingId, drawingId));
      db.update(t.cables)
        .set({ status: 'connected' })
        .where(and(mine, eq(t.cables.status, 'planned')))
        .run();
    }
    const base = and(eq(t.designBases.customerId, customerId), eq(t.designBases.drawingId, drawingId));
    db.delete(t.designBases).where(base).run();

    const log = (drawing: Drawing, before: object, after: object) =>
      writeAudit(db, actor, {
        customerId,
        action: 'update',
        objectType: 'drawings',
        objectId: drawing.id,
        before: { name: drawing.name, ...before },
        after: { name: drawing.name, ...after },
      });
    log(existing, { archivedAt: null }, { archivedAt: at });
    log(design, { kind: 'design' }, { kind: 'existing' });
    return { ok: true };
  }, immediate);
}
