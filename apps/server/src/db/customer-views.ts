import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { customerView, type ViewReply, type ViewSummary } from '@rackplanner/core';
import type { Dossier, Drawing, SessionUser } from '@rackplanner/schema';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Events } from '../events.ts';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { contents, current } from './designs.ts';
import type { Photos } from './photos.ts';
import * as t from './schema.ts';

/** What a customer gets, ready to send. The version changes when, and only when, the contents do. */
export interface ComposedView {
  version: string;
  json: string;
  /** The photos in it. Only these files may be fetched. */
  photoIds: ReadonlySet<string>;
}

type CustomerRow = typeof t.customers.$inferSelect;
const REMEMBERED = 100;

/** Designs that were shared with the customer and are still there. */
const sharedDesigns = (db: Db, customerId: string): Drawing[] =>
  db
    .select()
    .from(t.drawings)
    .where(
      and(
        eq(t.drawings.customerId, customerId),
        eq(t.drawings.kind, 'design'),
        isNull(t.drawings.archivedAt),
        isNotNull(t.drawings.sharedAt),
      ),
    )
    .orderBy(t.drawings.sharedAt)
    .all();

/** Which drawings a customer sees now: without a design it is the current one. */
interface Visible {
  designs: { id: string; name: string }[];
  open(designId: string | null): Dossier | null;
}

function live(db: Db, customer: CustomerRow): Visible {
  const designs = sharedDesigns(db, customer.id);
  return {
    designs,
    open(designId) {
      const drawing = designId ? designs.find((d) => d.id === designId) : current(db, customer.id);
      return drawing ? contents(db, drawing) : null;
    },
  };
}

function released(db: Db, customer: CustomerRow): Visible {
  const mine = eq(t.releasedDrawings.customerId, customer.id);
  const { drawingId, kind, name } = t.releasedDrawings;
  // A design that is not shared any more disappears at once, also while the view is paused.
  const stillShared = new Set(
    db
      .select({ id: t.drawings.id })
      .from(t.drawings)
      .where(and(eq(t.drawings.customerId, customer.id), isNotNull(t.drawings.sharedAt)))
      .all()
      .map((d) => d.id),
  );
  const kept = db
    .select({ id: drawingId, kind, name })
    .from(t.releasedDrawings)
    .where(mine)
    .all()
    .filter((d) => d.kind === 'existing' || stillShared.has(d.id));
  return {
    designs: kept.filter((d) => d.kind === 'design'),
    open(designId) {
      const wanted = kept.find((d) =>
        designId ? d.id === designId && d.kind === 'design' : d.kind === 'existing',
      );
      if (!wanted) return null;
      const row = db
        .select({ dossier: t.releasedDrawings.dossier })
        .from(t.releasedDrawings)
        .where(and(mine, eq(drawingId, wanted.id)))
        .get();
      return row ? (JSON.parse(gunzipSync(row.dossier).toString()) as Dossier) : null;
    },
  };
}

/**
 * The only place where data for customers is put together. Both the customer entrance and "view as
 * customer" read from here. Composed views are remembered until something of the customer changes.
 */
export class CustomerViews {
  readonly #db: Db;
  readonly #photos: Photos;
  readonly #remembered = new Map<string, Map<string | null, ComposedView | null>>();

  constructor(db: Db, events: Events, photos: Photos) {
    this.#db = db;
    this.#photos = photos;
    events.on('changed', (customerId) => this.#remembered.delete(customerId));
  }

  #customer(id: string): CustomerRow | undefined {
    return this.#db.select().from(t.customers).where(eq(t.customers.id, id)).get();
  }

  list(customerIds: readonly string[]): ViewSummary[] {
    const { id, name } = t.customers;
    return this.#db
      .select({ id, name })
      .from(t.customers)
      .where(inArray(id, [...customerIds]))
      .orderBy(sql`lower(${name})`)
      .all();
  }

  /** Null for a customer or design that does not exist, belongs to somebody else or is not shared. */
  read(customerId: string, designId: string | null): ComposedView | null {
    let views = this.#remembered.get(customerId);
    if (!views) {
      if (this.#remembered.size >= REMEMBERED) this.#remembered.clear();
      views = new Map();
      this.#remembered.set(customerId, views);
    }
    let view = views.get(designId);
    if (view === undefined) {
      view = this.#compose(customerId, designId);
      // Ids that lead nowhere are not remembered; anybody can make up many of those.
      if (view) views.set(designId, view);
    }
    return view;
  }

  #compose(customerId: string, designId: string | null): ComposedView | null {
    return this.#db.transaction(() => {
      const customer = this.#customer(customerId);
      if (!customer) return null;
      const visible = (customer.viewPausedAt ? released : live)(this.#db, customer);
      const dossier = visible.open(designId);
      if (!dossier) return null;
      const { id, name, shortCode, viewPausedAt } = customer;
      // Photos show what is there now, so they belong with the current drawing. While the view is paused
      // no new ones are added.
      const photos = designId
        ? []
        : this.#photos.list(id).filter((p) => !viewPausedAt || (p.shownAt && p.shownAt <= viewPausedAt));
      const view = customerView({ ...dossier, customer: { id, name, shortCode } }, customer, photos);
      const contents: Omit<ViewReply, 'version'> = {
        ...view,
        designs: visible.designs.map((d) => ({ id: d.id, name: d.name })),
      };
      const version = createHash('sha256').update(JSON.stringify(contents)).digest('base64url').slice(0, 22);
      const json = JSON.stringify({ version, ...contents } satisfies ViewReply);
      return { version, json, photoIds: new Set(view.photos.map((p) => p.id)) };
    });
  }
}

/** Holds on to what the customer sees now, or lets every change through again. */
export function pauseView(db: Db, customerId: string, paused: boolean, actor: SessionUser): boolean {
  return db.transaction(
    () => {
      const customer = db.select().from(t.customers).where(eq(t.customers.id, customerId)).get();
      const existing = customer && current(db, customerId);
      if (!existing) return false;
      if (paused === (customer.viewPausedAt !== null)) return true;
      db.delete(t.releasedDrawings).where(eq(t.releasedDrawings.customerId, customerId)).run();
      const viewPausedAt = paused ? new Date().toISOString() : null;
      if (paused) {
        for (const drawing of [existing, ...sharedDesigns(db, customerId)]) {
          const { id: drawingId, kind, name } = drawing;
          const dossier = gzipSync(JSON.stringify(contents(db, drawing)));
          db.insert(t.releasedDrawings).values({ customerId, drawingId, kind, name, dossier }).run();
        }
      }
      db.update(t.customers).set({ viewPausedAt }).where(eq(t.customers.id, customerId)).run();
      writeAudit(db, actor, {
        customerId,
        action: 'update',
        objectType: 'customers',
        objectId: customerId,
        before: { name: customer.name, viewPausedAt: customer.viewPausedAt },
        after: { name: customer.name, viewPausedAt },
      });
      return true;
    },
    { behavior: 'immediate' },
  );
}
