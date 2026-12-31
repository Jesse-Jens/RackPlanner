import type { AuthMode, Entrance, SessionInfo } from '@rackplanner/schema';
import type { FastifyInstance } from 'fastify';
import type { JWTVerifyGetKey } from 'jose';
import { AccessVerifier } from './auth/access.ts';
import { Accounts } from './auth/accounts.ts';
import { type Authenticate, createAuthenticator, SessionCookies } from './auth/authenticate.ts';
import { localAuthRoutes } from './auth/local.ts';
import { Backups } from './backup/service.ts';
import type { Config } from './config.ts';
import { appNameOf, brandOf } from './db/brand.ts';
import type { Db } from './db/client.ts';
import { CustomerViews } from './db/customer-views.ts';
import { Photos } from './db/photos.ts';
import { readSettings } from './db/settings.ts';
import { Events } from './events.ts';
import { createServer } from './http.ts';
import { accountRoutes } from './routes/accounts.ts';
import { backupRoutes } from './routes/backups.ts';
import { customerRoutes } from './routes/customers.ts';
import { developmentRoutes } from './routes/development.ts';
import { drawingRoutes } from './routes/drawings.ts';
import { exportRoutes } from './routes/exports.ts';
import { libraryRoutes } from './routes/library.ts';
import { photoRoutes } from './routes/photos.ts';
import { logoRoute, settingsRoutes } from './routes/settings.ts';
import { viewRoutes } from './routes/view.ts';

/** Everything the routes share. */
export interface Services {
  config: Config;
  db: Db;
  accounts: Accounts;
  events: Events;
  views: CustomerViews;
  photos: Photos;
  backups: Backups;
}

export interface AppOptions {
  config: Config;
  db: Db;
  logger?: boolean;
  /** For tests: a fixed user instead of signing in, or the keys of a made-up identity provider. */
  authenticate?: Partial<Record<Entrance, Authenticate>>;
  accessKeys?: JWTVerifyGetKey;
  /** For tests, which cannot wait for the usual 25 seconds. */
  heartbeatMs?: number;
}

export interface App {
  staff: FastifyInstance;
  customer: FastifyInstance;
  services: Services;
}

/** Two listeners on one database: one for staff and one for customers. */
export async function buildApp(options: AppOptions): Promise<App> {
  const { config, db, logger = false } = options;
  const events = new Events();
  const accounts = new Accounts(db, events);
  const photos = new Photos(db, config.dataDir);
  const views = new CustomerViews(db, events, photos);
  const backups = new Backups({ db, photos, dataDir: config.dataDir, hour: config.backupHour });
  const services: Services = { config, db, accounts, events, views, photos, backups };
  const access = config.access && new AccessVerifier(config.access, options.accessKeys);
  const healthy = () => {
    try {
      return db.$client.prepare('select 1').get() !== undefined;
    } catch {
      return false;
    }
  };

  const listener = (entrance: Entrance, routes: (api: FastifyInstance) => void) => {
    const cookies = new SessionCookies(accounts, entrance, config.publicUrls[entrance]);
    const authenticate =
      options.authenticate?.[entrance] ??
      createAuthenticator({ config, entrance, db, accounts, cookies, access });
    return createServer({
      config,
      entrance,
      authenticate,
      healthy,
      logger,
      api: async (api) => {
        sessionRoute(api, entrance, services, authenticate);
        logoRoute(api, services);
        const publicUrl = config.publicUrls[entrance];
        if (config.authMode === 'local' && publicUrl) {
          await localAuthRoutes(api, {
            db,
            accounts,
            cookies,
            entrance,
            publicUrl,
            appName: () => appNameOf(db, config),
          });
        }
        if (config.authMode === 'development') developmentRoutes(api, services, entrance, cookies);
        // The same routes on both sides: "view as customer" shows exactly what a customer gets.
        viewRoutes(api, services, { entrance, authenticate, heartbeatMs: options.heartbeatMs });
        routes(api);
      },
    });
  };

  return {
    staff: await listener('staff', (api) => {
      accountRoutes(api, services);
      customerRoutes(api, services);
      drawingRoutes(api, services);
      exportRoutes(api, services);
      photoRoutes(api, services);
      libraryRoutes(api, services);
      settingsRoutes(api, services);
      backupRoutes(api, services);
    }),
    customer: await listener('customer', () => {}),
    services,
  };
}

/** The first thing the interface asks: who am I, and how can I sign in? */
function sessionRoute(
  api: FastifyInstance,
  entrance: Entrance,
  { config, db, accounts, backups }: Services,
  authenticate: Authenticate,
): void {
  const authMode: AuthMode = config.authMode;
  api.get('/session', { config: { access: 'public' } }, async (request): Promise<SessionInfo> => {
    const user = await authenticate(request);
    const welcome = user && (user.role === 'customer') === (entrance === 'customer') ? user : null;
    return {
      appName: appNameOf(db, config),
      brand: brandOf(db),
      sourceUrl: config.sourceUrl,
      entrance,
      authMode,
      user: welcome,
      settings: welcome && entrance === 'staff' ? readSettings(db) : null,
      backupAttention: welcome?.role === 'admin' && backups.needsAttention(),
      needsSetup: authMode === 'local' && entrance === 'staff' && !accounts.hasAdmin(),
    };
  });
}
