import { existsSync } from 'node:fs';
import type { BackupInfo } from '@rackplanner/schema';
import { generateSecret } from 'otplib';
import { Accounts, setupUrl } from './auth/accounts.ts';
import { checkBackup, databaseIn, listBackups, makeBackup, restoreBackup } from './backup/files.ts';
import { dataDirOf, loadConfig } from './config.ts';
import { SYSTEM, writeAudit } from './db/audit.ts';
import { connect, type Db, migrationsLeft } from './db/client.ts';
import { addDemo } from './demo/add.ts';
import { Events } from './events.ts';

/** Commands for whoever looks after the server. Without a command the application starts. */

const HELP = `Commands:
  start            start the application (this happens without a command too)
  backups          list the backups
  backup           make a backup now; the application may be running
  check [name]     check one backup, or all of them
  restore <name>   put a backup back; stop the application first
  invite <email>   a new link to sign in, for an administrator who lost a device
  demo             add two made-up customers to an empty installation`;

const [command = 'start', name] = process.argv.slice(2);
const dataDir = dataDirOf(process.env);

const line = ({ name, bytes, photos }: BackupInfo) =>
  `${name.padEnd(28)} ${(bytes / 1_000_000).toFixed(1).padStart(8)} MB ${String(photos).padStart(6)} photos`;

const fail = (...lines: string[]) => {
  console.error(lines.join('\n'));
  process.exitCode = 1;
};

/** The database of the application, that may be running. Bringing it up to date is left to the application. */
function running(): Db | null {
  const file = databaseIn(dataDir);
  if (existsSync(file) && migrationsLeft(file) === 0) return connect(file);
  fail('Start this version of the application first.');
  return null;
}

switch (command) {
  case 'start':
    try {
      await import('./main.ts');
    } catch (error) {
      // Something the person who starts it can solve, so without the lines of code around it.
      if (!(error instanceof Error) || !error.message.startsWith('Refusing to start')) throw error;
      const { cause } = error;
      fail(error.message, ...(cause instanceof Error ? [`The reason: ${cause.message}`] : []));
      // The database may be open already.
      process.exit();
    }
    break;
  case 'backups': {
    const backups = await listBackups(dataDir);
    console.log(backups.length > 0 ? backups.map(line).join('\n') : 'There are no backups yet.');
    break;
  }
  case 'backup':
    console.log(line(await makeBackup({ dataDir, reason: 'manual' })));
    break;
  case 'check': {
    const names = name ? [name] : (await listBackups(dataDir)).map((b) => b.name);
    for (const one of names) {
      const problems = await checkBackup(dataDir, one);
      if (problems.length > 0) fail(`${one}: ${problems.join('; ')}`);
      else console.log(`${one}: ok`);
    }
    break;
  }
  case 'restore': {
    if (!name) {
      fail('Say which backup, for example the newest one:', ...(await listBackups(dataDir)).map(line));
      break;
    }
    const result = await restoreBackup(dataDir, name);
    if (!result.ok) {
      fail(`Nothing was changed: ${result.problems.join('; ')}.`);
      break;
    }
    console.log(
      [
        `${name} was restored.`,
        ...(result.before ? [`What was there before is kept as ${result.before}.`] : []),
        'Everybody has to sign in again. Changes from after the backup are gone, so check whether:',
        '- accounts that were blocked since then are active again;',
        '- customers that were deleted since then are back.',
      ].join('\n'),
    );
    break;
  }
  case 'invite': {
    // For local accounts. Whoever can run this command can read the database too, so it gives away nothing new.
    const config = loadConfig(process.env);
    if (config.authMode !== 'local') {
      fail('This is only for local accounts. With Cloudflare Access somebody signs in there.');
      break;
    }
    const db = running();
    if (!db) break;
    const accounts = new Accounts(db, new Events());
    const user = accounts.findActive(name ?? '', 'staff');
    if (user?.role !== 'admin') {
      fail('There is no active administrator with this address. Others get a link from an administrator.');
    } else {
      const token = accounts.invite(user.id, generateSecret());
      writeAudit(db, SYSTEM, { action: 'invite', objectType: 'user', objectId: user.id });
      console.log(
        `Open this address within 72 hours. It replaces the password and all passkeys of ${user.email}:`,
      );
      console.log(setupUrl(config, user.role, token));
    }
    db.$client.close();
    break;
  }
  case 'demo': {
    const db = running();
    if (!db) break;
    if (addDemo(db)) console.log('Two made-up customers were added.');
    else fail('There are customers already, so nothing was added.');
    db.$client.close();
    break;
  }
  default:
    fail(`Unknown command: ${command}`, HELP);
}
