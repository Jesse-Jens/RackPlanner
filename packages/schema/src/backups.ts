/** Why a backup was made. */
export const BACKUP_REASONS = ['daily', 'manual', 'update', 'restore'] as const;
export type BackupReason = (typeof BACKUP_REASONS)[number];

export interface BackupInfo {
  /** Also the name of its folder. */
  name: string;
  createdAt: string;
  reason: BackupReason;
  /** Size of the database. Photos are shared between backups, so their size says little. */
  bytes: number;
  photos: number;
}

export interface BackupStatus {
  /** Newest first. */
  backups: BackupInfo[];
  /** The last attempt went wrong at this time. */
  failedAt: string | null;
}
