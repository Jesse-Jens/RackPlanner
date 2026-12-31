import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { generate } from 'otplib';

/**
 * Runs the container as docker-compose.local.yml starts it, and goes through the life of an installation:
 * the first administrator, a customer, a backup, a mistake and a restore. Needs Docker and an image:
 *
 *   docker build -t rackplanner .
 *   node apps/server/test/container.ts
 */

const STAFF = 'http://localhost:3000';
const CUSTOMER = 'http://localhost:3001';
const PASSWORD = 'voorbeeld van een lang wachtwoord';
const EMAIL = 'beheer@example.com';
const cwd = resolve(import.meta.dirname, '../../..');

// A project of its own, so an installation on the same computer is not touched.
const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', '-p', 'rackplanner-test', '-f', 'docker-compose.local.yml', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const inside = (...args: string[]) => compose('exec', '-T', 'app', ...args).trim();
const command = (...args: string[]) => compose('run', '--rm', '-T', 'app', ...args).trim();
const start = () => compose('up', '--detach', '--no-build', '--wait');

let cookie = '';
async function call(method: string, path: string, body?: unknown, origin = STAFF): Promise<Response> {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: { origin, cookie, ...(body !== undefined && { 'content-type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const set = response.headers.getSetCookie()[0]?.split(';')[0];
  if (set) cookie = set;
  return response;
}

function expect(what: string, found: unknown, wanted: unknown): void {
  if (JSON.stringify(found) !== JSON.stringify(wanted)) {
    throw new Error(`${what}: found ${JSON.stringify(found)}, expected ${JSON.stringify(wanted)}`);
  }
  console.log(`ok  ${what}`);
}
function refuses(what: string, run: () => string): void {
  let output: string | null = null;
  try {
    output = run();
  } catch {
    // This is what should happen.
  }
  expect(what, output, null);
}
const names = async () =>
  ((await (await call('GET', '/customers')).json()) as { name: string }[]).map((c) => c.name);

try {
  start();
  expect('answers when asked for its health', await (await fetch(`${STAFF}/healthz`)).json(), {
    status: 'ok',
  });
  expect('does not run as root', inside('id', '-u') !== '0', true);
  refuses('cannot change its own files', () => inside('touch', '/app/x'));
  expect('can write its data', inside('sh', '-c', 'touch /data/x && rm /data/x && echo yes'), 'yes');
  expect('has the interface', (await (await fetch(STAFF)).text()).includes('<div id="root">'), true);
  expect('asks to sign in', (await call('GET', '/customers')).status, 401);
  expect(
    'hides staff routes from customers',
    (await call('GET', '/customers', undefined, CUSTOMER)).status,
    404,
  );

  const token = /\/setup#(\S+)/.exec(compose('logs', 'app'))?.[1] ?? '';
  const invite = (await (await call('POST', '/auth/invite', { token })).json()) as { totpSecret: string };
  const secret = invite.totpSecret;
  const profile = { name: 'Beheer', email: EMAIL };
  const code = await generate({ secret });
  const made = await call('POST', '/auth/setup/password', { token, profile, password: PASSWORD, code });
  expect('makes the first administrator with the code from the log', made.status, 200);
  const customer = { name: 'Voorbeeldklant', shortCode: 'VK', drawingName: 'Bestaand' };
  const { id } = (await (await call('POST', '/customers', customer)).json()) as { id: string };
  expect('keeps a customer', await names(), ['Voorbeeldklant']);

  const backup = /\S+_manual/.exec(command('backup'))?.[0] ?? '';
  expect('checks the backup', command('check', backup), `${backup}: ok`);
  expect(
    'deletes the customer',
    (await call('DELETE', `/customers/${id}`, { name: customer.name })).status,
    200,
  );
  expect('has no customers left', await names(), []);
  refuses('does not restore while the application runs', () => command('restore', backup));
  compose('stop', 'app');
  expect('restores the backup', command('restore', backup).includes('was restored'), true);
  start();
  expect('ended all sessions', (await call('GET', '/customers')).status, 401);
  // A code can be used only once, so wait for the next one.
  const next = await generate({ secret, epoch: Math.floor(Date.now() / 1000) + 30 });
  await new Promise((done) => setTimeout(done, 30_000 - (Date.now() % 30_000) + 200));
  const signIn = await call('POST', '/auth/password', { email: EMAIL, password: PASSWORD, code: next });
  expect('lets the administrator sign in again', signIn.status, 200);
  expect('has the customer back', await names(), ['Voorbeeldklant']);
  const link = /\/setup#(\S+)/.exec(command('invite', EMAIL))?.[1] ?? '';
  const again = await call('POST', '/auth/invite', { token: link });
  expect('lets an administrator who lost a phone start over', again.status, 200);
  refuses('makes no link for somebody else', () => command('invite', 'iemand@example.com'));
  refuses('adds no demo data next to a customer', () => command('demo'));
  expect('writes no errors in the log', /"level":(50|60)/.test(compose('logs', 'app')), false);
} catch (error) {
  console.error(error);
  console.error(compose('logs', '--tail', '50', 'app'));
  process.exitCode = 1;
} finally {
  compose('down', '--volumes');
}
