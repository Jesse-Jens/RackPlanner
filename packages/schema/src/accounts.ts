import { z } from 'zod';
import { zId } from './entities.ts';
import { type Entrance, ROLES, type Role } from './enums.ts';
import type { Brand, Settings } from './settings.ts';

export const zEmail = z.email().max(254).toLowerCase();
const zName = z.string().trim().min(1).max(120);
/** Long enough to resist guessing; no rules about which characters, following NIST SP 800-63B. */
export const zPassword = z.string().min(12).max(200);
export const zTotpCode = z.string().regex(/^\d{6}$/);
const zToken = z.string().min(20).max(100);
/** Checked in detail by the WebAuthn library; here only its outer shape. */
const zCredential = z.looseObject({ id: z.string().min(1).max(1400), type: z.literal('public-key') });

export const zPasswordSignIn = z.strictObject({
  email: zEmail,
  password: z.string().min(1).max(200),
  code: zTotpCode,
});
export const zPasskeySignIn = z.strictObject({ challengeId: zId, credential: zCredential });

/** The first administrator has no account yet and gives a name and address while setting up. */
export const zProfile = z.strictObject({ name: zName, email: zEmail });
export const zOpenInvite = z.strictObject({ token: zToken });
export const zPasswordSetup = z.strictObject({
  token: zToken,
  profile: zProfile.optional(),
  password: zPassword,
  code: zTotpCode,
});
export const zPasskeySetupOptions = z.strictObject({ token: zToken, profile: zProfile.optional() });
export const zPasskeySetup = z.strictObject({
  token: zToken,
  profile: zProfile.optional(),
  challengeId: zId,
  credential: zCredential,
});
export const zAddPasskey = z.strictObject({ challengeId: zId, name: zName, credential: zCredential });

const customerIds = z.array(zId).max(500);
export const zCreateUser = z.strictObject({
  name: zName,
  email: zEmail,
  role: z.enum(ROLES),
  customerIds: customerIds.default([]),
});
export const zUpdateUser = z.strictObject({
  name: zName.optional(),
  role: z.enum(ROLES).optional(),
  disabled: z.boolean().optional(),
  customerIds: customerIds.optional(),
});

export const zSessionUser = z.object({ id: zId, name: zName, role: z.enum(ROLES) });
export type SessionUser = z.infer<typeof zSessionUser>;

export type AuthMode = 'cloudflare-access' | 'local' | 'development';

export interface SessionInfo {
  appName: string;
  brand: Brand;
  sourceUrl: string;
  entrance: Entrance;
  authMode: AuthMode;
  user: SessionUser | null;
  /** Only for staff who are signed in. */
  settings: Settings | null;
  /** For an administrator: the daily backup is missing or failed. */
  backupAttention: boolean;
  /** True until the first administrator has been created. */
  needsSetup: boolean;
}

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: Role;
  disabled: boolean;
  lastSignInAt: string | null;
  customerIds: string[];
  /** Local accounts only: whether the person has finished setting up. */
  ready: boolean;
}

export interface OwnAccount {
  email: string;
  hasPassword: boolean;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
}

export interface InviteInfo {
  /** Null for the first administrator. */
  profile: { name: string; email: string; role: Role } | null;
  totpSecret: string;
  totpUri: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  customerId: string | null;
  customerName: string | null;
  actorName: string;
  action: string;
  objectType: string;
  objectId: string;
  before: unknown;
  after: unknown;
}

export type CreateUser = z.input<typeof zCreateUser>;
export type UpdateUser = z.input<typeof zUpdateUser>;
