import { join } from 'node:path';
import { LIBRARY } from '@rackplanner/library';
import { generateSecret } from 'otplib';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { SYSTEM } from './db/audit.ts';
import { openDatabase } from './db/client.ts';
import { syncTemplates } from './db/library.ts';

const config = loadConfig(process.env);
const db = openDatabase(join(config.dataDir, 'rackplanner.db'));
syncTemplates(db, LIBRARY);

const { staff, customer, services } = await buildApp({ config, db, logger: true });
const { accounts } = services;

for (const email of config.initialAdminEmails) {
  // Only when there is no administrator yet, so this cannot bring back an account that was disabled.
  if (!accounts.hasAdmin()) accounts.create({ email, name: email, role: 'admin' }, SYSTEM);
}
if (config.authMode === 'cloudflare-access' && !accounts.hasAdmin()) {
  throw new Error('Refusing to start: there is no administrator yet; set INITIAL_ADMIN_EMAILS.');
}

await staff.listen({ host: config.host, port: config.ports.staff });
await customer.listen({ host: config.host, port: config.ports.customer });

if (config.authMode === 'local' && !accounts.hasAdmin()) {
  const code = accounts.invite(null, generateSecret());
  // Written directly instead of through the logger, so it is easy to find and copy.
  console.log(
    `\nNo administrator yet. Open this address within 72 hours to create one:\n${config.publicUrls.staff}/setup#${code}\n`,
  );
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await Promise.all([staff.close(), customer.close()]);
    db.$client.close();
    process.exit(0);
  });
}
