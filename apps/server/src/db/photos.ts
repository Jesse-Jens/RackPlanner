import { randomUUIDv7 } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Face, Photo, PhotoSize, SessionUser } from '@rackplanner/schema';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { writeAudit } from './audit.ts';
import type { Db } from './client.ts';
import { current } from './designs.ts';
import * as t from './schema.ts';

/** Longest side in pixels. Enough to read the text on a label, and nobody has to wait for it. */
const SIDE: Record<PhotoSize, number> = { small: 480, large: 2560 };
const PER_CUSTOMER = 1000;
/** A photo of 100 megapixels is no photo of a rack, and unpacking it takes hundreds of megabytes. */
const MAX_PIXELS = 100_000_000;

// The library can read much more than photos. Only these three are switched on, whatever a file says it is.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'],
});
sharp.cache(false);

type Failure = { ok: false; error: 'not_found' | 'not_a_photo' | 'too_many' };
export type PhotoFiles = Record<PhotoSize, Buffer>;

/** What the first bytes say, not what the sender says. */
function isPhoto(bytes: Buffer): boolean {
  const starts = (text: string, at = 0) => bytes.subarray(at, at + text.length).toString('latin1') === text;
  return starts('\xff\xd8\xff') || starts('\x89PNG\r\n\x1a\n') || (starts('RIFF') && starts('WEBP', 8));
}

/** Draws the photo again. Nothing of the file itself is kept, so no place, device or hidden contents. */
export async function redraw(bytes: Buffer): Promise<PhotoFiles | null> {
  if (!isPhoto(bytes)) return null;
  const at = async (size: PhotoSize) =>
    sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .autoOrient()
      .resize({ width: SIDE[size], height: SIDE[size], fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
  try {
    return { small: await at('small'), large: await at('large') };
  } catch {
    return null;
  }
}

/** A logo keeps its transparent background. Large enough for a sharp print. */
export async function redrawLogo(
  bytes: Buffer,
): Promise<{ png: Buffer; width: number; height: number } | null> {
  if (!isPhoto(bytes)) return null;
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .autoOrient()
      .resize({ width: 800, height: 240, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    return { png: data, width: info.width, height: info.height };
  } catch {
    return null;
  }
}

/** Photos of racks. Every question names the customer; the file is only found through its record. */
export class Photos {
  readonly #db: Db;
  readonly #dir: string;

  constructor(db: Db, dataDir: string) {
    this.#db = db;
    this.#dir = join(dataDir, 'photos');
  }

  #path(customerId: string, photoId: string, size: PhotoSize): string {
    // Ids become part of a path here, so they may be nothing else than an id.
    for (const id of [customerId, photoId]) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) throw new Error('This id cannot be used for a file');
    }
    return join(this.#dir, customerId, `${photoId}-${size}.jpg`);
  }

  #mine(customerId: string, photoId: string) {
    return and(eq(t.photos.customerId, customerId), eq(t.photos.id, photoId));
  }

  #find(customerId: string, photoId: string) {
    return this.#db.select().from(t.photos).where(this.#mine(customerId, photoId)).get();
  }

  list(customerId: string): Photo[] {
    const { id, rackId, side, takenAt, addedBy, shownAt } = t.photos;
    return this.#db
      .select({ id, rackId, side, takenAt, addedBy, shownAt })
      .from(t.photos)
      .where(eq(t.photos.customerId, customerId))
      .orderBy(asc(takenAt), asc(id))
      .all();
  }

  /** Where the file is. Null when the photo does not exist or belongs to somebody else. */
  file(customerId: string, photoId: string, size: PhotoSize): string | null {
    if (!this.#find(customerId, photoId)) return null;
    const path = this.#path(customerId, photoId, size);
    return existsSync(path) ? path : null;
  }

  /** The rack in the current drawing that this id goes back to. */
  #rackName(customerId: string, rackId: string): string | null {
    const drawing = current(this.#db, customerId);
    if (!drawing) return null;
    const { racks } = t;
    const here = and(eq(racks.customerId, customerId), eq(racks.drawingId, drawing.id));
    const same = sql`coalesce(${racks.originId}, ${racks.id}) = ${rackId}`;
    return this.#db.select({ name: racks.name }).from(racks).where(and(here, same)).get()?.name ?? null;
  }

  async add(
    customerId: string,
    photo: { rackId: string; side: Face; takenAt: string },
    bytes: Buffer,
    actor: SessionUser,
  ): Promise<{ ok: true; photo: Photo } | Failure> {
    const name = this.#rackName(customerId, photo.rackId);
    if (!name) return { ok: false, error: 'not_found' };
    const stored = this.#db
      .select({ n: count() })
      .from(t.photos)
      .where(eq(t.photos.customerId, customerId))
      .get();
    if ((stored?.n ?? 0) >= PER_CUSTOMER) return { ok: false, error: 'too_many' };
    const files = await redraw(bytes);
    if (!files) return { ok: false, error: 'not_a_photo' };
    const row = { ...photo, id: randomUUIDv7(), addedBy: actor.name, shownAt: null };
    await this.store(customerId, row.id, files);
    try {
      this.#db.transaction(() => {
        this.#db
          .insert(t.photos)
          .values({ ...row, customerId })
          .run();
        writeAudit(this.#db, actor, {
          customerId,
          action: 'insert',
          objectType: 'photos',
          objectId: row.id,
          after: { rack: name, side: row.side, takenAt: row.takenAt },
        });
      });
    } catch (error) {
      // For instance because the customer was removed in the meantime.
      await this.#unlink(customerId, row.id);
      throw error;
    }
    return { ok: true, photo: row };
  }

  async store(customerId: string, photoId: string, files: PhotoFiles): Promise<void> {
    await mkdir(join(this.#dir, customerId), { recursive: true });
    for (const size of ['small', 'large'] as const) {
      await writeFile(this.#path(customerId, photoId, size), files[size]);
    }
  }

  async #unlink(customerId: string, photoId: string): Promise<void> {
    for (const size of ['small', 'large'] as const) {
      await rm(this.#path(customerId, photoId, size), { force: true });
    }
  }

  update(
    customerId: string,
    photoId: string,
    { side, shown }: { side?: Face | undefined; shown?: boolean | undefined },
    actor: SessionUser,
  ): boolean {
    return this.#db.transaction(
      () => {
        const photo = this.#find(customerId, photoId);
        if (!photo) return false;
        const isShown = photo.shownAt !== null;
        const set = {
          ...(side && side !== photo.side && { side }),
          ...(shown !== undefined &&
            shown !== isShown && { shownAt: shown ? new Date().toISOString() : null }),
        };
        if (Object.keys(set).length === 0) return true;
        this.#db.update(t.photos).set(set).where(this.#mine(customerId, photoId)).run();
        const rack = this.#rackName(customerId, photo.rackId);
        writeAudit(this.#db, actor, {
          customerId,
          action: 'update',
          objectType: 'photos',
          objectId: photoId,
          before: { rack, ...('side' in set && { side: photo.side }), shownAt: photo.shownAt },
          after: { rack, shownAt: photo.shownAt, ...set },
        });
        return true;
      },
      { behavior: 'immediate' },
    );
  }

  async remove(customerId: string, photoId: string, actor: SessionUser): Promise<boolean> {
    const photo = this.#find(customerId, photoId);
    if (!photo) return false;
    this.#db.transaction(() => {
      this.#db.delete(t.photos).where(this.#mine(customerId, photoId)).run();
      const { rackId, side, takenAt } = photo;
      writeAudit(this.#db, actor, {
        customerId,
        action: 'delete',
        objectType: 'photos',
        objectId: photoId,
        before: { rack: this.#rackName(customerId, rackId), side, takenAt },
      });
    });
    await this.#unlink(customerId, photoId);
    return true;
  }

  /** Files without a record, for instance after the server stopped halfway. New ones may still get theirs. */
  async removeStrays(now = new Date()): Promise<number> {
    const files = await readdir(this.#dir, { recursive: true, withFileTypes: true }).catch(() => []);
    const rows = this.#db.select({ customerId: t.photos.customerId, id: t.photos.id }).from(t.photos).all();
    const known = new Set(
      rows.flatMap((r) => (['small', 'large'] as const).map((size) => this.#path(r.customerId, r.id, size))),
    );
    let removed = 0;
    for (const file of files) {
      const path = join(file.parentPath, file.name);
      if (!file.isFile() || known.has(path)) continue;
      const { mtimeMs } = await stat(path);
      if (now.getTime() - mtimeMs < 86_400_000) continue;
      await rm(path, { force: true });
      removed += 1;
    }
    return removed;
  }

  /** After the customer itself is gone; the records went with it. */
  async removeAll(customerId: string): Promise<void> {
    this.#path(customerId, 'x', 'small');
    await rm(join(this.#dir, customerId), { recursive: true, force: true });
  }
}
