import { generateSecret } from 'otplib';
import { buildApp } from './app.ts';
import { setupUrl } from './auth/accounts.ts';
import { openInstallation } from './backup/update.ts';
import { builtIn } from './builtin.ts';
import { loadConfig } from './config.ts';
import { SYSTEM } from './db/audit.ts';
import { syncLibrary } from './db/library.ts';

const config = loadConfig(process.env);
const db = await openInstallation(config.dataDir);
syncLibrary(db, builtIn());

const { staff, customer, services } = await buildApp({ config, db, logger: true });
const { accounts, backups } = services;

for (const email of config.initialAdminEmails) {
  // Only when there is no administrator yet, so this cannot bring back an account that was disabled.
  if (!accounts.hasAdmin()) accounts.create({ email, name: email, role: 'admin' }, SYSTEM);
}
if (config.authMode === 'cloudflare-access' && !accounts.hasAdmin()) {
  throw new Error('Refusing to start: there is no administrator yet; set INITIAL_ADMIN_EMAILS.');
}

await staff.listen({ host: config.host, port: config.ports.staff });
await customer.listen({ host: config.host, port: config.ports.customer });
void backups.start(staff.log);

if (config.authMode === 'local' && !accounts.hasAdmin()) {
  const url = setupUrl(config, 'admin', accounts.invite(null, generateSecret()));
  // Written directly instead of through the logger, so it is easy to find and copy.
  console.log(`\nNo administrator yet. Open this address within 72 hours to create one:\n${url}\n`);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await Promise.all([staff.close(), customer.close(), backups.stop()]);
    db.$client.close();
    process.exit(0);
  });
}
