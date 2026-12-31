import { resolve } from 'node:path';
import type { AuthMode, Entrance } from '@rackplanner/schema';
import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());
const flag = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const zDataDir = z.string().default(resolve(import.meta.dirname, '../../../data'));

const zEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  APP_NAME: z.string().trim().min(1).max(60).default('RackPlanner'),
  SOURCE_URL: z.url().default('https://github.com/jesse-jens/rackplanner'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  CUSTOMER_PORT: z.coerce.number().int().min(0).max(65_535).default(3001),
  DATA_DIR: zDataDir,
  BACKUP_HOUR: z.coerce.number().int().min(0).max(23).default(3),
  AUTH_MODE: optional(z.enum(['cloudflare-access', 'local'])),
  PUBLIC_URL: optional(z.url()),
  CUSTOMER_PUBLIC_URL: optional(z.url()),
  TRUST_PROXY: flag,
  CF_ACCESS_TEAM_DOMAIN: optional(z.string().regex(/^[a-z0-9-]+\.cloudflareaccess\.com$/)),
  CF_ACCESS_AUD: optional(z.string().min(10)),
  CF_ACCESS_CUSTOMER_AUD: optional(z.string().min(10)),
  INITIAL_ADMIN_EMAILS: z.string().default(''),
});

export interface AccessConfig {
  teamDomain: string;
  audience: Record<Entrance, string>;
}

export interface Config {
  mode: 'development' | 'test' | 'production';
  appName: string;
  sourceUrl: string;
  host: string;
  ports: Record<Entrance, number>;
  dataDir: string;
  /** Local time at which the daily backup is made. */
  backupHour: number;
  webDir: string;
  authMode: AuthMode;
  /** Address people type. Null in development, where any loopback name works. */
  publicUrls: Record<Entrance, string | null>;
  trustProxy: boolean;
  access: AccessConfig | null;
  initialAdminEmails: string[];
}

const refuse = (reason: string): never => {
  throw new Error(`Refusing to start: ${reason}`);
};
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/** Only this setting, for commands that do not start the application. */
export const dataDirOf = (env: NodeJS.ProcessEnv): string => resolve(zDataDir.parse(env.DATA_DIR));

/** Reads and checks all settings. Anything that would leave the app open or half configured is an error. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = zEnv.safeParse(env);
  if (!result.success) return refuse(`check these settings.\n${z.prettifyError(result.error)}`);
  const parsed = result.data;
  const authMode: AuthMode = parsed.AUTH_MODE ?? 'development';
  if (authMode === 'development') {
    if (parsed.NODE_ENV !== 'development') refuse('set AUTH_MODE to "cloudflare-access" or "local".');
    if (!LOOPBACK.has(parsed.HOST)) refuse('the development user is only available on the loopback address.');
  }

  let publicUrls: Config['publicUrls'] = {
    staff: parsed.PUBLIC_URL ?? null,
    customer: parsed.CUSTOMER_PUBLIC_URL ?? null,
  };
  if (authMode === 'local') {
    publicUrls = {
      staff: publicUrls.staff ?? `http://localhost:${parsed.PORT}`,
      customer: publicUrls.customer ?? `http://localhost:${parsed.CUSTOMER_PORT}`,
    };
  }
  for (const url of [publicUrls.staff, publicUrls.customer]) {
    if (!url) continue;
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' && !LOOPBACK.has(hostname)) refuse(`${url} has to use https.`);
  }

  let access: AccessConfig | null = null;
  if (authMode === 'cloudflare-access') {
    const { CF_ACCESS_TEAM_DOMAIN: teamDomain, CF_ACCESS_AUD, CF_ACCESS_CUSTOMER_AUD } = parsed;
    if (!teamDomain || !CF_ACCESS_AUD || !CF_ACCESS_CUSTOMER_AUD) {
      return refuse('CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD and CF_ACCESS_CUSTOMER_AUD are all required.');
    }
    if (CF_ACCESS_AUD === CF_ACCESS_CUSTOMER_AUD)
      refuse('the two Access applications need their own audience.');
    if (!publicUrls.staff || !publicUrls.customer) refuse('PUBLIC_URL and CUSTOMER_PUBLIC_URL are required.');
    access = { teamDomain, audience: { staff: CF_ACCESS_AUD, customer: CF_ACCESS_CUSTOMER_AUD } };
  }

  return {
    mode: parsed.NODE_ENV,
    appName: parsed.APP_NAME,
    sourceUrl: parsed.SOURCE_URL,
    host: parsed.HOST,
    ports: { staff: parsed.PORT, customer: parsed.CUSTOMER_PORT },
    dataDir: resolve(parsed.DATA_DIR),
    backupHour: parsed.BACKUP_HOUR,
    webDir: resolve(import.meta.dirname, '../../web/dist'),
    authMode,
    publicUrls,
    // In development the name in the address decides who gets in, so nobody may make up another one.
    trustProxy: parsed.TRUST_PROXY && authMode !== 'development',
    access,
    initialAdminEmails: parsed.INITIAL_ADMIN_EMAILS.split(',')
      .map((address) => address.trim().toLowerCase())
      .filter(Boolean),
  };
}
