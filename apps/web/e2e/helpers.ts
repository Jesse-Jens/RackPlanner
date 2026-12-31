import { type ChildProcess, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { type Browser, test as base, expect, type Page } from '@playwright/test';
import type { CustomerSummary, Dossier } from '@rackplanner/schema';

/** Every test fails on an error in the browser console, and closes the browsers of others that it opened. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page, browser }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(message.text());
      });
      await use(problems);
      // A page that stays open follows the changes of later tests and takes up memory.
      const others = browser.contexts().filter((context) => context !== page.context());
      const found = [...problems];
      await Promise.all(others.map((context) => context.close()));
      expect(found).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** A server with an empty database, for tests about the installation itself. Resolves when it wrote `ready`. */
export async function ownServer(
  port: number,
  settings: Record<string, string>,
  ready: RegExp,
): Promise<[ChildProcess, string]> {
  const DATA_DIR = `${import.meta.dirname}/../.e2e-data-${port}`;
  rmSync(DATA_DIR, { recursive: true, force: true });
  const ports = { PORT: String(port), CUSTOMER_PORT: String(port + 1) };
  const env = { PATH: process.env.PATH, ...ports, DATA_DIR, ...settings };
  const cwd = `${import.meta.dirname}/..`;
  const server = spawn(process.execPath, ['../server/src/main.ts'], { cwd, env });
  const found = await new Promise<string>((resolve, reject) => {
    let output = '';
    server.stdout?.on('data', (chunk) => {
      output += chunk;
      const match = ready.exec(output)?.[0];
      if (match) resolve(match);
    });
    server.once('exit', () => reject(new Error(output)));
  });
  return [server, found];
}

/** Address of the first drawing of a customer, found by its short code. */
export async function drawingOf(page: Page, code: string, origin = ''): Promise<string> {
  const customers = (await (await page.request.get(`${origin}/api/customers`)).json()) as CustomerSummary[];
  const customer = customers.find((c) => c.shortCode === code);
  return `/customers/${customer?.id}/drawings/${customer?.drawings[0]?.id}`;
}
const pageOf = (drawing: string) => drawing.replace('/customers/', '/c/').replace('/drawings/', '/d/');

/** Opens a drawing. Tests that only look use the demo customer "VL". */
export async function openApp(
  page: Page,
  { origin = '', view = 'rack', code = 'VL' }: { origin?: string; view?: string; code?: string } = {},
): Promise<void> {
  await page.goto(`${origin}${pageOf(await drawingOf(page, code, origin))}?view=${view}`);
  await expect(page.getByRole('navigation', { name: 'Onderdelen' })).toBeVisible();
  if (view === 'rack') {
    await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });
  }
}

export async function dossierOf(page: Page, code: string): Promise<Dossier> {
  return (await (await page.request.get(`/api${await drawingOf(page, code)}`)).json()) as Dossier;
}

/** The server only accepts changes that a browser sends from the app itself. */
export const headers = { 'sec-fetch-site': 'same-origin' };

/**
 * A copy of a demo customer for a test that changes something, so tests that run at the same time do
 * not get in each other's way.
 */
export async function copyOfDemo(page: Page, from: string, code: string): Promise<void> {
  const source = await dossierOf(page, from);
  const created = await page.request.post('/api/customers', {
    headers,
    data: { name: `Test ${code}`, shortCode: code, drawingName: 'Test' },
  });
  const { id: customerId, drawingId } = await created.json();
  const idOf = (id: string) => `${code}-${id}`;
  const isId = (key: string) => key === 'id' || /(Id|Ids)$/.test(key);
  const translate = (row: object) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => {
        if (key === 'customerId') return [key, customerId];
        if (key === 'drawingId') return [key, drawingId];
        if (key === 'modelId' || !isId(key) || value === null) return [key, value];
        return [key, Array.isArray(value) ? value.map(idOf) : idOf(value as string)];
      }),
    );
  const changes = Object.entries(source).flatMap(([type, rows]) =>
    Array.isArray(rows)
      ? rows.map((row) => {
          const value = translate(row);
          return { op: 'insert', type, key: value.id ?? value.portId, value };
        })
      : [],
  );
  const response = await page.request.post(`/api/customers/${customerId}/drawings/${drawingId}/commands`, {
    headers,
    data: { id: crypto.randomUUID(), changes, revisions: {} },
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** Id of a port, found through the API so tests can use names. */
export async function portId(page: Page, device: string, modelKey: string, code = 'VL'): Promise<string> {
  const dossier = await dossierOf(page, code);
  const owner = [...dossier.devices, ...dossier.endpoints].find((d) => d.name === device);
  const port = dossier.ports.find(
    (p) => (p.deviceId ?? p.endpointId) === owner?.id && p.modelKey === modelKey,
  );
  if (!port) throw new Error(`No port ${modelKey} on ${device}`);
  return port.id;
}

export const details = (page: Page) => page.getByRole('complementary', { name: /Details/ });
export const notice = (page: Page) => page.locator('.notices');
export const syncStatus = (page: Page) => page.getByRole('status', { name: 'Status' });

/** The built application at the entrance for customers. */
export const CUSTOMER = 'http://127.0.0.1:3101';
export const customerOf = async (page: Page, code: string) => {
  const list = (await (await page.request.get('/api/customers')).json()) as CustomerSummary[];
  const found = list.find((c) => c.shortCode === code);
  if (!found) throw new Error(`No customer ${code}`);
  return found;
};

/** A browser of its own in which a customer is signed in. Errors in its console count as well. */
export async function signedIn(
  browser: Browser,
  problems: string[],
  email: string,
  size?: object,
): Promise<Page> {
  const context = await browser.newContext(size);
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await context.request.post(`${CUSTOMER}/api/dev/sign-in`, {
    headers: { ...headers, origin: CUSTOMER },
    data: { email },
  });
  await page.goto(CUSTOMER);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  return page;
}

/** A copy of the bakery with an account for its customer. */
export async function dossierWithAccount(page: Page, code: string): Promise<{ id: string; email: string }> {
  await copyOfDemo(page, 'VBB', code);
  const { id } = await customerOf(page, code);
  const email = `${code.toLowerCase()}@klant.example`;
  const data = { name: `Klant ${code}`, email, role: 'customer', customerIds: [id] };
  expect((await page.request.post('/api/users', { headers, data })).status()).toBe(200);
  return { id, email };
}
