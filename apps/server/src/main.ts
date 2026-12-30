import { join } from 'node:path';
import { LIBRARY } from '@rackplanner/library';
import { buildApp } from './app.ts';
import { createAuthenticator } from './auth.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/client.ts';
import { syncTemplates } from './db/library.ts';

const config = loadConfig(process.env);
const authenticate = createAuthenticator(config);
const db = openDatabase(join(config.dataDir, 'rackplanner.db'));
syncTemplates(db, LIBRARY);

const app = await buildApp({ config, db, authenticate, logger: true });
await app.listen({ host: config.host, port: config.port });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    db.$client.close();
    process.exit(0);
  });
}
