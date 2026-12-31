import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { generate, generateSecret } from 'otplib';
import { describe, expect, it } from 'vitest';
import { ACCESS_HEADER } from '../src/auth/access.ts';
import { loadConfig } from '../src/config.ts';
import { SYSTEM } from '../src/db/audit.ts';
import * as t from '../src/db/schema.ts';
import { asPage, testApp, testConfig } from './helpers.ts';

const ACCESS_ENV = {
  AUTH_MODE: 'cloudflare-access',
  CF_ACCESS_TEAM_DOMAIN: 'example.cloudflareaccess.com',
  CF_ACCESS_AUD: 'audience-for-staff',
  CF_ACCESS_CUSTOMER_AUD: 'audience-for-customers',
  PUBLIC_URL: 'https://rack.example.com',
  CUSTOMER_PUBLIC_URL: 'https://klant.example.com',
};
const ISSUER = 'https://example.cloudflareaccess.com';

async function accessApp() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const context = await testApp({
    config: testConfig(ACCESS_ENV),
    accessKeys: createLocalJWKSet({ keys: [jwk] }),
  });
  const { accounts } = context.apps.services;
  accounts.create({ name: 'Beheer', email: 'admin@example.com', role: 'admin' }, SYSTEM);
  accounts.create(
    {
      name: 'Klant',
      email: 'klant@example.com',
      role: 'customer',
      customerIds: [context.one.dossier.customer.id],
    },
    SYSTEM,
  );
  const token = (
    over: { email?: string | null; aud?: string; iss?: string; exp?: string; forged?: boolean } = {},
  ) => {
    const { email = 'admin@example.com', aud = 'audience-for-staff', iss = ISSUER, exp = '5m' } = over;
    return new SignJWT(email === null ? {} : { email })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(iss)
      .setAudience(aud)
      .setIssuedAt(exp.startsWith('-') ? '-1h' : undefined)
      .setExpirationTime(exp)
      .sign(over.forged ? other.privateKey : privateKey);
  };
  const asStaff = (jwt?: string, extra: Record<string, string> = {}) =>
    context.app.inject({
      url: '/api/customers',
      headers: { host: 'rack.example.com', ...(jwt && { [ACCESS_HEADER]: jwt }), ...extra },
    });
  return { ...context, accounts, token, asStaff };
}

describe('Cloudflare Access', () => {
  it('accepts a valid token of a known user', async () => {
    const { asStaff, token } = await accessApp();
    expect((await asStaff(await token())).statusCode).toBe(200);
  });

  it('refuses a missing, forged, expired or misdirected token', async () => {
    const { asStaff, token } = await accessApp();
    const bad = {
      missing: undefined,
      empty: '',
      garbage: 'not.a.token',
      forged: await token({ forged: true }),
      'wrong audience': await token({ aud: 'audience-for-customers' }),
      'wrong issuer': await token({ iss: 'https://other.cloudflareaccess.com' }),
      expired: await token({ exp: '-1m' }),
      'no email': await token({ email: null }),
    };
    for (const [name, jwt] of Object.entries(bad)) {
      expect((await asStaff(jwt)).statusCode, name).toBe(401);
    }
  });

  it('never trusts the header with only an email address', async () => {
    const { asStaff } = await accessApp();
    const headers = { 'cf-access-authenticated-user-email': 'admin@example.com' };
    expect((await asStaff(undefined, headers)).statusCode).toBe(401);
  });

  it('refuses unknown and disabled users, and logs that once', async () => {
    const { asStaff, token, accounts, db } = await accessApp();
    const stranger = await token({ email: 'stranger@example.com' });
    expect((await asStaff(stranger)).statusCode).toBe(401);
    expect((await asStaff(stranger)).statusCode).toBe(401);
    const log = db.select().from(t.auditEvents).all();
    expect(log.filter((e) => e.action === 'sign_in_refused')).toMatchObject([
      { objectId: 'stranger@example.com' },
    ]);

    accounts.create({ name: 'Tech', email: 'tech@example.com', role: 'technician' }, SYSTEM);
    const jwt = await token({ email: 'Tech@example.com' });
    expect((await asStaff(jwt)).statusCode).toBe(200);
    const id = accounts.findActive('tech@example.com', 'staff')?.id ?? '';
    accounts.update(id, { disabled: true }, SYSTEM);
    expect((await asStaff(jwt)).statusCode).toBe(401);
  });

  it('keeps the two entrances apart, also for an administrator', async () => {
    const { customerApp, app, token } = await accessApp();
    const at = (jwt: string, url: string) =>
      customerApp.inject({ url, headers: { host: 'klant.example.com', [ACCESS_HEADER]: jwt } });
    const admin = await token({ aud: 'audience-for-customers' });
    expect((await at(admin, '/api/customers')).statusCode).toBe(404);
    expect((await at(admin, '/api/view')).statusCode).toBe(401);
    const customer = await token({ email: 'klant@example.com', aud: 'audience-for-customers' });
    for (const url of ['/api/customers', '/api/users', '/api/audit', '/api/models']) {
      expect((await at(customer, url)).statusCode, url).toBe(404);
    }
    const onStaff = await app.inject({
      url: '/api/customers',
      headers: { host: 'rack.example.com', [ACCESS_HEADER]: await token({ email: 'klant@example.com' }) },
    });
    expect(onStaff.statusCode).toBe(401);
  });

  it('does not answer to another host name', async () => {
    const { app, token } = await accessApp();
    const headers = { host: 'klant.example.com', [ACCESS_HEADER]: await token() };
    expect((await app.inject({ url: '/api/customers', headers })).statusCode).toBe(404);
  });
});

const LOCAL_ENV = { AUTH_MODE: 'local' };
const HOST = { host: 'localhost:3000' };

async function localApp() {
  const context = await testApp({ config: testConfig(LOCAL_ENV) });
  const page = asPage(context.apps.staff);
  const post = (url: string, payload: object, cookie = '') =>
    page.inject({ method: 'POST', url: `/api${url}`, payload, headers: { ...HOST, cookie } });
  const get = (url: string, cookie = '') => page.inject({ url: `/api${url}`, headers: { ...HOST, cookie } });
  return { ...context, accounts: context.apps.services.accounts, post, get };
}

const cookieOf = (response: { headers: Record<string, unknown> }) =>
  String(response.headers['set-cookie']).split(';')[0] ?? '';

/** Goes through the whole set-up of the first administrator. */
async function withAdmin() {
  const context = await localApp();
  const secret = generateSecret();
  const token = context.accounts.invite(null, secret);
  const code = await generate({ secret, epoch: Math.floor(Date.now() / 1000) - 30 });
  const response = await context.post('/auth/setup/password', {
    token,
    profile: { name: 'Eerste beheerder', email: 'Admin@example.com' },
    password: 'een lang wachtwoord',
    code,
  });
  return { ...context, secret, token, response, cookie: cookieOf(response) };
}

describe('local accounts', () => {
  it('creates the first administrator with a one-time code', async () => {
    const { get, post, response, cookie, token } = await withAdmin();
    expect(response.json()).toEqual({ ok: true });
    expect(String(response.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict/);
    expect((await get('/session', cookie)).json()).toMatchObject({
      user: { name: 'Eerste beheerder', role: 'admin' },
      needsSetup: false,
    });
    expect((await post('/auth/invite', { token })).statusCode).toBe(404);
  });

  it('refuses a short password or a wrong code while setting up', async () => {
    const { accounts, post } = await localApp();
    const token = accounts.invite(null, generateSecret());
    const setup = { token, profile: { name: 'A', email: 'a@example.com' }, code: '000000' };
    expect((await post('/auth/setup/password', { ...setup, password: 'kort' })).statusCode).toBe(400);
    const wrong = await post('/auth/setup/password', { ...setup, password: 'een lang wachtwoord' });
    expect(wrong.json()).toEqual({ error: 'wrong_code' });
    expect(accounts.hasAdmin()).toBe(false);
  });

  it('signs in with password and code, and accepts each code once', async () => {
    const { post, get, secret } = await withAdmin();
    const body = {
      email: 'admin@example.com',
      password: 'een lang wachtwoord',
      code: await generate({ secret }),
    };
    const first = await post('/auth/password', body);
    expect(first.statusCode).toBe(200);
    expect((await get('/customers', cookieOf(first))).statusCode).toBe(200);
    expect((await post('/auth/password', body)).statusCode).toBe(401);
  });

  it('gives the same answer for an unknown account and a wrong password, and logs both', async () => {
    const { post, secret, db } = await withAdmin();
    const code = await generate({ secret });
    const unknown = await post('/auth/password', { email: 'x@example.com', password: 'nope', code });
    const wrong = await post('/auth/password', { email: 'admin@example.com', password: 'nope', code });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.body).toBe(wrong.body);
    const refused = db.select().from(t.auditEvents).all();
    expect(refused.filter((e) => e.action === 'sign_in_refused')).toHaveLength(2);
    expect(JSON.stringify(refused)).not.toContain('nope');
  });

  it('stops after ten wrong attempts', async () => {
    const { apps, post } = await withAdmin();
    const attempt = { email: 'admin@example.com', password: 'nope', code: '123456' };
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      // Another address every time, so the limit per account is what stops it.
      const response = await apps.staff.inject({
        method: 'POST',
        url: '/api/auth/password',
        payload: attempt,
        remoteAddress: `192.0.2.${i + 1}`,
        headers: { ...HOST, 'sec-fetch-site': 'same-origin' },
      });
      codes.push(response.statusCode);
    }
    expect(codes).toEqual([...Array(10).fill(401), 429]);
    // And the limit per address.
    const same = await Promise.all(Array.from({ length: 11 }, () => post('/auth/password', attempt)));
    expect(same.at(-1)?.statusCode).toBe(429);
  });

  it('ends sessions on signing out and on losing access, and invites other people', async () => {
    const { post, get, cookie, accounts, db } = await withAdmin();
    const page = (url: string, payload: object, method: 'POST' | 'PATCH' = 'POST') =>
      method === 'POST' ? post(url, payload, cookie) : null;
    const created = await page('/users', { name: 'Tech', email: 'tech@example.com', role: 'technician' });
    const { id } = created?.json() ?? {};
    const { url } = (await page(`/users/${id}/invite`, {}))?.json() ?? {};
    expect(url).toMatch(/^http:\/\/localhost:3000\/setup#.{43}$/);
    const token = url.split('#')[1];
    const invite = (await post('/auth/invite', { token })).json();
    expect(invite.profile).toEqual({ name: 'Tech', email: 'tech@example.com', role: 'technician' });
    const setup = await post('/auth/setup/password', {
      token,
      password: 'nog een lang wachtwoord',
      code: await generate({ secret: invite.totpSecret }),
    });
    const tech = cookieOf(setup);
    expect((await get('/customers', tech)).statusCode).toBe(200);
    accounts.update(id, { disabled: true }, SYSTEM);
    expect((await get('/customers', tech)).statusCode).toBe(401);

    // Only hashes are stored.
    const stored = JSON.stringify([db.select().from(t.sessions).all(), db.select().from(t.invites).all()]);
    expect(stored).not.toContain(cookie.split('=')[1]);

    await post('/auth/sign-out', {}, cookie);
    expect((await get('/customers', cookie)).statusCode).toBe(401);
  });

  it('does not let the last administrator be removed or demoted', async () => {
    const { accounts } = await withAdmin();
    const id = accounts.findActive('admin@example.com', 'staff')?.id ?? '';
    expect(accounts.update(id, { disabled: true }, SYSTEM)).toEqual({ ok: false, error: 'last_admin' });
    expect(accounts.update(id, { role: 'reader' }, SYSTEM)).toEqual({ ok: false, error: 'last_admin' });
  });
});

describe('starting the server', () => {
  it('refuses settings that leave the app open or half configured', () => {
    const refused: Record<string, string>[] = [
      {},
      { NODE_ENV: 'development', HOST: '0.0.0.0' },
      { NODE_ENV: 'production', AUTH_MODE: '' },
      { AUTH_MODE: 'none' },
      { AUTH_MODE: 'cloudflare-access' },
      { ...ACCESS_ENV, CF_ACCESS_CUSTOMER_AUD: ACCESS_ENV.CF_ACCESS_AUD },
      { ...ACCESS_ENV, CUSTOMER_PUBLIC_URL: '' },
      { AUTH_MODE: 'local', PUBLIC_URL: 'http://rack.example.com' },
    ];
    for (const env of refused) expect(() => loadConfig(env), JSON.stringify(env)).toThrow();
    expect(loadConfig(ACCESS_ENV).authMode).toBe('cloudflare-access');
    expect(loadConfig({ AUTH_MODE: 'local' }).publicUrls.staff).toBe('http://localhost:3000');
  });

  it('only has a development user on a loopback name', async () => {
    const { apps } = await testApp({ config: { ...testConfig(), authMode: 'development' } });
    expect((await apps.staff.inject('/api/customers')).statusCode).toBe(200);
    // Another site can point its own name at this computer.
    const rebind = { host: 'rebind.example.com', origin: 'http://rebind.example.com' };
    const accountsOf = (headers?: object) =>
      apps.customer.inject({ url: '/api/dev/accounts', headers: { ...headers } });
    expect((await accountsOf()).statusCode).toBe(200);
    expect((await accountsOf(rebind)).statusCode).toBe(404);
    const signIn = { method: 'POST', url: '/api/dev/sign-in', headers: rebind } as const;
    expect((await apps.customer.inject({ ...signIn, payload: { email: 'a@example.com' } })).statusCode).toBe(
      404,
    );
    // And a proxy header must not be able to make up the name.
    const dev = { NODE_ENV: 'development', TRUST_PROXY: 'true' };
    expect(loadConfig(dev)).toMatchObject({ authMode: 'development', trustProxy: false });
    const { createAuthenticator } = await import('../src/auth/authenticate.ts');
    const { db, accounts } = apps.services;
    const make = (mode: 'development' | 'production') =>
      createAuthenticator({
        config: { authMode: 'development', mode },
        entrance: 'staff',
        db,
        accounts,
        cookies: null as never,
        access: null,
      });
    expect(() => make('production')).toThrow(/Refusing/);
    const as = (hostname: string) => make('development')({ hostname } as never);
    expect(as('localhost')).toMatchObject({ role: 'admin' });
    expect(as('rebind.example.com')).toBeNull();
  });
});
