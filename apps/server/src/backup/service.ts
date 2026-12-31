import type { BackupInfo, BackupReason, BackupStatus } from '@rackplanner/schema';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/client.ts';
import type { Photos } from '../db/photos.ts';
import { readSettings } from '../db/settings.ts';
import { listBackups, makeBackup, removeOldBackups } from './files.ts';

const LOOK_EVERY_MS = 10 * 60_000;
const TOO_OLD_MS = 48 * 3_600_000;

/** The last time a daily backup should have been made, in the time zone of the server. */
export function lastPlanned(now: Date, hour: number): Date {
  const planned = new Date(now);
  planned.setHours(hour, 0, 0, 0);
  if (planned > now) planned.setDate(planned.getDate() - 1);
  return planned;
}

/** Makes a backup every day and removes the old ones, for as long as the application runs. */
export class Backups {
  readonly #db: Db;
  readonly #dataDir: string;
  readonly #hour: number;
  readonly #photos: Photos;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<BackupInfo> | null = null;
  #newest: string | null = null;
  #failedAt: string | null = null;

  constructor(options: { db: Db; dataDir: string; hour: number; photos: Photos }) {
    this.#db = options.db;
    this.#dataDir = options.dataDir;
    this.#hour = options.hour;
    this.#photos = options.photos;
  }

  async start(log: Pick<FastifyBaseLogger, 'info' | 'error'>): Promise<void> {
    const look = async () => {
      try {
        const made = await this.look(new Date());
        if (made) log.info({ backup: made.name }, 'backup made');
      } catch (error) {
        log.error(error, 'backup failed');
      }
    };
    this.#timer = setInterval(() => void look(), LOOK_EVERY_MS);
    this.#timer.unref();
    await look();
  }

  /** Waits for a backup that is being made, so the database is not closed halfway. */
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#running?.catch(() => {});
  }

  /** Does what is due: also after the computer was off at the planned hour. */
  async look(now: Date): Promise<BackupInfo | null> {
    this.#newest = (await listBackups(this.#dataDir))[0]?.createdAt ?? null;
    const planned = lastPlanned(now, this.#hour).toISOString();
    const made = !this.#newest || this.#newest < planned ? await this.make('daily', now) : null;
    if (made) await this.#photos.removeStrays(now);
    await removeOldBackups(this.#dataDir, readSettings(this.#db).backupKeepDays, now);
    return made;
  }

  get busy(): boolean {
    return this.#running !== null;
  }

  async make(reason: BackupReason, now = new Date()): Promise<BackupInfo> {
    if (this.#running) return this.#running;
    this.#running = makeBackup({ dataDir: this.#dataDir, reason, now, client: this.#db.$client });
    try {
      const made = await this.#running;
      this.#newest = made.createdAt;
      this.#failedAt = null;
      return made;
    } catch (error) {
      this.#failedAt = now.toISOString();
      throw error;
    } finally {
      this.#running = null;
    }
  }

  async status(): Promise<BackupStatus> {
    return { backups: await listBackups(this.#dataDir), failedAt: this.#failedAt };
  }

  /** Whether an administrator should have a look. */
  needsAttention(now = Date.now()): boolean {
    if (!this.#timer) return false;
    return this.#failedAt !== null || !this.#newest || now - Date.parse(this.#newest) > TOO_OLD_MS;
  }
}
