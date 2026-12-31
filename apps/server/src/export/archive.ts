import { randomUUIDv7 } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  applyCommand,
  checkDossier,
  type Finding,
  indexNetwork,
  rewriteIds,
  type SolvedFinding,
} from '@rackplanner/core';
import {
  type Change,
  DEFAULT_SETTINGS,
  type Dossier,
  ENTITY_TYPES,
  FACES,
  keyOf,
  PHOTO_MAX_BYTES,
  type SessionUser,
  zCustomer,
  zDossier,
  zId,
  zViewSettings,
} from '@rackplanner/schema';
import { eq, inArray } from 'drizzle-orm';
import { type Entry, openPromise, type ZipFile } from 'yauzl';
import yazl from 'yazl';
import { z } from 'zod';
import { writeAudit } from '../db/audit.ts';
import type { Db } from '../db/client.ts';
import { baseOf, contents, insertDesign } from '../db/designs.ts';
import { DrawingStore, insertDrawing } from '../db/drawing-store.ts';
import { type Photos, redraw } from '../db/photos.ts';
import * as t from '../db/schema.ts';

/**
 * A complete customer in one ZIP file: to keep, or to take to another installation. It has everything
 * except accounts and the audit log, which belong to the installation and not to the customer.
 */

const FORMAT = 'rackplanner-dossier';
/** Goes up when an older version of the application cannot read the file any more. */
const VERSION = 1;

const at = z.iso.datetime({ offset: true });
const zManifest = z.object({ format: z.literal(FORMAT), version: z.number().int().min(1), exportedAt: at });
const zCustomerFile = z.strictObject({
  id: zId,
  name: zCustomer.shape.name,
  shortCode: z.string().trim().min(1).max(12),
  internalNotes: z.string().max(8000),
  ...zViewSettings.shape,
});
const text = z.string().max(400);
const zSolved: z.ZodType<SolvedFinding> = z.object({
  id: zId,
  at,
  solvedBy: text,
  finding: z.object({
    key: text,
    code: z.string().max(60) as unknown as z.ZodType<Finding['code']>,
    group: z.enum(['technical', 'security']),
    severity: z.enum(['error', 'warning', 'attention', 'unverifiable']),
    values: z.record(z.string().max(60), z.union([z.string().max(2000), z.number()])),
    places: z
      .array(
        z.object({
          kind: z.enum(['rack', 'device', 'port', 'cable', 'endpoint', 'vlan']),
          id: zId,
          name: text,
        }),
      )
      .max(5000),
    rackIds: z.array(zId).max(1000),
  }),
});
const zDrawingFile = z.strictObject({
  dossier: zDossier,
  /** For a design: the current drawing as it was when the design was made. */
  base: zDossier.nullable(),
  solved: z.array(zSolved).max(100_000),
});
type DrawingFile = z.output<typeof zDrawingFile>;
const zPhotoFile = z.strictObject({
  file: z.string().regex(/^photos\/\d{1,5}\.jpg$/),
  rackId: zId,
  side: z.enum(FACES),
  takenAt: at,
  addedAt: at,
  addedBy: text,
  shownAt: at.nullable(),
});

/** Null when the customer does not exist. */
export function writeArchive(
  db: Db,
  photos: Photos,
  customerId: string,
): { stream: Readable; shortCode: string } | null {
  const zip = new yazl.ZipFile();
  const json = (name: string, value: unknown) => zip.addBuffer(Buffer.from(JSON.stringify(value)), name);
  const found = db.transaction(() => {
    const row = db.select().from(t.customers).where(eq(t.customers.id, customerId)).get();
    if (!row) return null;
    const { createdAt: _, viewPausedAt: __, ...customer } = row;
    json('manifest.json', { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString() });
    json('customer.json', customer);
    const drawings = db.select().from(t.drawings).where(eq(t.drawings.customerId, customerId)).all();
    drawings.forEach((drawing, i) => {
      const file: DrawingFile = {
        dossier: contents(db, drawing),
        base: baseOf(db, drawing),
        solved: DrawingStore.open(db, customerId, drawing.id)?.solved(100_000) ?? [],
      };
      json(`drawings/${i + 1}.json`, file);
    });
    return { shortCode: row.shortCode, photos: photosOf(db, customerId) };
  });
  if (!found) return null;
  const listed: z.input<typeof zPhotoFile>[] = [];
  for (const { id, customerId: _, ...photo } of found.photos) {
    const path = photos.file(customerId, id, 'large');
    if (!path) continue;
    const file = `photos/${listed.length + 1}.jpg`;
    listed.push({ ...photo, file });
    // Photos are packed already.
    zip.addFile(path, file, { compress: false });
  }
  json('photos.json', listed);
  zip.end();
  // A photo that disappears while it is being read must not take the server down.
  zip.on('error', (error: Error) => (zip.outputStream as Readable).destroy(error));
  return { stream: zip.outputStream as Readable, shortCode: found.shortCode };
}

const photosOf = (db: Db, customerId: string) =>
  db.select().from(t.photos).where(eq(t.photos.customerId, customerId)).all();

const MAX_FILES = 3000;
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const NAMES = /^(manifest|customer|photos)\.json$|^drawings\/\d{1,4}\.json$|^photos\/\d{1,5}\.jpg$/;

/** Something is wrong with the file; the message says what, without repeating what was in it. */
export class ArchiveError extends Error {
  readonly reason: 'not_an_archive' | 'too_new' | 'archive_invalid';
  readonly file: string | null;
  constructor(reason: ArchiveError['reason'], file: string | null = null) {
    super(`${reason}${file ? ` in ${file}` : ''}`);
    this.reason = reason;
    this.file = file;
  }
}

/** Reads only files with a name it knows, and never more than they are allowed to be. */
class Archive {
  readonly #zip: ZipFile;
  readonly #entries: Map<string, Entry>;
  #left = MAX_TOTAL_BYTES;

  private constructor(zip: ZipFile, entries: Map<string, Entry>) {
    this.#zip = zip;
    this.#entries = entries;
  }

  static async open(path: string): Promise<Archive> {
    let zip: ZipFile;
    try {
      // Checks names for "..", absolute paths and backslashes, and sizes against what comes out.
      zip = await openPromise(path, { lazyEntries: true, autoClose: false, strictFileNames: true });
    } catch {
      throw new ArchiveError('not_an_archive');
    }
    try {
      if (zip.entryCount > MAX_FILES) throw new ArchiveError('archive_invalid');
      const entries = new Map<string, Entry>();
      await new Promise<void>((done, fail) => {
        zip.on('entry', (entry: Entry) => {
          const { fileName } = entry;
          if (!NAMES.test(fileName) || entries.has(fileName) || entry.isEncrypted()) {
            return fail(new ArchiveError('archive_invalid'));
          }
          entries.set(fileName, entry);
          zip.readEntry();
        });
        zip.on('end', done);
        zip.on('error', () => fail(new ArchiveError('not_an_archive')));
        zip.readEntry();
      });
      return new Archive(zip, entries);
    } catch (error) {
      zip.close();
      throw error;
    }
  }

  close(): void {
    this.#zip.close();
  }

  names(prefix: string): string[] {
    const number = (name: string) => Number(/\d+/.exec(name)?.[0]);
    return [...this.#entries.keys()]
      .filter((name) => name.startsWith(prefix))
      .toSorted((a, b) => number(a) - number(b));
  }

  async read(name: string, limit: number): Promise<Buffer> {
    const entry = this.#entries.get(name);
    if (!entry || entry.uncompressedSize > limit) throw new ArchiveError('archive_invalid', name);
    const parts: Buffer[] = [];
    let size = 0;
    try {
      const stream = await this.#zip.openReadStreamPromise(entry);
      for await (const part of stream as AsyncIterable<Buffer>) {
        size += part.length;
        this.#left -= part.length;
        // What a file says about its own size is not believed.
        if (size > limit || this.#left < 0) throw new Error('too large');
        parts.push(part);
      }
    } catch {
      throw new ArchiveError('archive_invalid', name);
    }
    return Buffer.concat(parts);
  }

  async json<S extends z.ZodType>(name: string, schema: S): Promise<z.output<S>> {
    const bytes = await this.read(name, MAX_JSON_BYTES);
    let value: unknown;
    try {
      value = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new ArchiveError('archive_invalid', name);
    }
    const result = schema.safeParse(value);
    if (!result.success) throw new ArchiveError('archive_invalid', name);
    return result.data;
  }
}

export interface Imported {
  id: string;
  name: string;
  shortCode: string;
}

/**
 * Makes a new customer out of an archive. Nothing is stored before everything has been checked; what
 * comes in follows the same rules as what somebody enters in the application.
 */
export async function readArchive(
  db: Db,
  photos: Photos,
  path: string,
  actor: SessionUser,
): Promise<Imported> {
  const archive = await Archive.open(path);
  try {
    const manifest = await archive.json('manifest.json', zManifest).catch(() => {
      throw new ArchiveError('not_an_archive');
    });
    if (manifest.version > VERSION) throw new ArchiveError('too_new');
    const customer = await archive.json('customer.json', zCustomerFile);
    const files: [string, DrawingFile][] = [];
    for (const name of archive.names('drawings/')) files.push([name, await archive.json(name, zDrawingFile)]);
    const current = files.filter(
      ([
        ,
        {
          dossier: { drawing },
        },
      ]) => isCurrent(drawing),
    );
    if (current.length !== 1) throw new ArchiveError('archive_invalid');
    for (const [name, { dossier, base }] of files) {
      if (!isSound(dossier, customer.id) || (base && !isSound(base, customer.id)))
        throw new ArchiveError('archive_invalid', name);
    }
    const listed = await archive.json('photos.json', z.array(zPhotoFile).max(MAX_FILES));

    const idOf = newIds(db, customer.id, files);
    const customerId = idOf(customer.id);
    const drawings = files.map(([name, file]) => [name, moved(file, idOf)] as const);
    const rows: (typeof t.photos.$inferInsert)[] = [];
    try {
      for (const { file, ...photo } of listed) {
        const images = await redraw(await archive.read(file, PHOTO_MAX_BYTES));
        if (!images) throw new ArchiveError('archive_invalid', file);
        const row = { ...photo, id: randomUUIDv7(), customerId, rackId: idOf(photo.rackId) };
        await photos.store(customerId, row.id, images);
        rows.push(row);
      }
      return db.transaction(() => save(db, { ...customer, id: customerId }, drawings, rows, actor), {
        behavior: 'immediate',
      });
    } catch (error) {
      await photos.removeAll(customerId);
      throw error;
    }
  } finally {
    archive.close();
  }
}

const isCurrent = ({ kind, archivedAt }: Dossier['drawing']) => kind === 'existing' && !archivedAt;

/** Everything belongs to this customer and drawing, and keeps the rules for entering it by hand. */
function isSound(dossier: Dossier, customerId: string): boolean {
  const { customer, drawing } = dossier;
  if (customer.id !== customerId || drawing.customerId !== customerId) return false;
  if ((drawing.kind === 'design') !== (drawing.basedOnRevision !== null)) return false;
  const changes = ENTITY_TYPES.flatMap((type) =>
    (dossier[type] as never[]).map((value) => ({ op: 'insert', type, key: keyOf(type, value), value })),
  ) as Change[];
  if (new Set(changes.map((c) => `${c.type}|${c.key}`)).size !== changes.length) return false;
  const lists = Object.fromEntries(ENTITY_TYPES.map((type) => [type, []]));
  const empty = { customer, drawing, ...lists } as unknown as Dossier;
  return changes.length === 0 || applyCommand(empty, { changes, revisions: {} }).ok;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * A customer that is not here (any more) keeps its ids, so QR codes on its racks still work. Next to
 * the original it gets new ones. An id that is in use by somebody else is refused by the database.
 */
function newIds(db: Db, customerId: string, files: readonly [string, DrawingFile][]): (id: string) => string {
  const drawingIds = files.map(([, { dossier }]) => dossier.drawing.id);
  const taken =
    db.select({ id: t.customers.id }).from(t.customers).where(eq(t.customers.id, customerId)).get() ??
    db.select({ id: t.drawings.id }).from(t.drawings).where(inArray(t.drawings.id, drawingIds)).get();
  const real = [customerId, ...drawingIds].every((id) => UUID.test(id));
  if (!taken && real) return (id) => id;
  const ids = new Map<string, string>();
  return (id) => {
    const known = ids.get(id) ?? randomUUIDv7();
    ids.set(id, known);
    return known;
  };
}

/** The drawing with its new ids. Decisions about findings are found again by running the checks on both. */
function movedDrawing(dossier: Dossier, idOf: (id: string) => string): Dossier {
  const next = rewriteIds(dossier, idOf);
  if (next.drawing.id === dossier.drawing.id || dossier.acceptances.length === 0) return next;
  const run = (d: Dossier) => checkDossier(indexNetwork(d), d, DEFAULT_SETTINGS);
  const [old, now] = [run(dossier), run(next)];
  const keys = new Map<string, string>();
  old.forEach((finding, i) => {
    const same = now[i];
    if (same?.code === finding.code) keys.set(finding.key, same.key);
  });
  const acceptances = next.acceptances.map((a) => ({
    ...a,
    findingKey: keys.get(a.findingKey) ?? a.findingKey,
  }));
  return { ...next, acceptances };
}

const moved = ({ dossier, base, solved }: DrawingFile, idOf: (id: string) => string): DrawingFile => ({
  dossier: movedDrawing(dossier, idOf),
  base: base && movedDrawing(base, idOf),
  solved: solved.map((s) => ({
    ...s,
    id: idOf(s.id),
    finding: {
      ...s.finding,
      places: s.finding.places.map((p) => ({ ...p, id: idOf(p.id) })),
      rackIds: s.finding.rackIds.map(idOf),
    },
  })),
});

function save(
  db: Db,
  customer: z.output<typeof zCustomerFile>,
  drawings: readonly (readonly [string, DrawingFile])[],
  photos: readonly (typeof t.photos.$inferInsert)[],
  actor: SessionUser,
): Imported {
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
    if (i < 0 || !next) throw new ArchiveError('archive_invalid');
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
      throw new ArchiveError('archive_invalid', file);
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
