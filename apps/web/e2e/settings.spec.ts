import type { ChildProcess } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, headers, ownServer, test } from './helpers.ts';

/** Style and backups hold for the whole installation, so these tests have a server of their own. */
const PORT = 3120;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = join(import.meta.dirname, `../.e2e-data-${PORT}`);
let server: ChildProcess;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [server] = await ownServer(PORT, { NODE_ENV: 'development' }, /listening/);
});
test.afterAll(() => {
  server.kill();
});

test('gives the application a name, colours and a logo, also for customers', async ({ page, browser }) => {
  await page.goto(`${BASE}/settings`);
  await page.getByLabel('Naam', { exact: true }).fill('Voorbeeld BV');
  const accent = page.getByLabel('Kleur van knoppen en links', { exact: true });
  await accent.fill('#ffcc00');
  await expect(page.getByText('Deze kleur is te licht')).toBeVisible();
  const save = page.getByRole('button', { name: 'Opslaan' });
  await expect(save).toBeDisabled();
  await accent.fill('#7a2048');
  await save.click();
  await expect(page.locator('.brand')).toHaveText('Voorbeeld BV');
  // A button under the mouse is darker.
  await page.mouse.move(0, 0);
  await expect(save).toHaveCSS('background-color', 'rgb(122, 32, 72)');

  const file = page.locator('input[type=file]');
  await file.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await expect(page.getByText('Dit is geen PNG-, JPEG- of WebP-afbeelding')).toBeVisible();
  await file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: await pictureFrom(page) });
  await expect(page.locator('.brand').getByRole('img', { name: 'Voorbeeld BV' })).toBeVisible();

  const customer = await browser.newPage();
  await customer.goto(`http://127.0.0.1:${PORT + 1}`);
  const logo = customer.getByRole('img', { name: 'Voorbeeld BV' }).first();
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8);
  await expect(customer).toHaveTitle(/Voorbeeld BV/);
  await customer.close();

  await page.getByRole('button', { name: 'Logo verwijderen' }).click();
  await expect(page.locator('.brand')).toHaveText('Voorbeeld BV');
});

test('makes a backup, and says when a deleted customer is gone from the backups', async ({ page }) => {
  await page.goto(`${BASE}/settings`);
  const backups = page.getByRole('region', { name: 'Back-ups' });
  // The first one of the day was made when the server started.
  await expect(backups.getByRole('cell', { name: 'Dagelijks' })).toBeVisible();
  await backups.getByRole('button', { name: 'Nu een back-up maken' }).click();
  await expect(page.getByText('De back-up is gemaakt.')).toBeVisible();
  await expect(backups.getByRole('cell', { name: 'Handmatig' })).toBeVisible();
  await page.getByLabel(/^Bewaar back-ups/).fill('7');
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByText('Opgeslagen')).toBeVisible();

  const data = { name: 'Weg BV', shortCode: 'WEG', drawingName: 'Bestaand' };
  const made = await (await page.request.post(`${BASE}/api/customers`, { headers, data })).json();
  await page.goto(`${BASE}/c/${made.id}`);
  const day = new Date();
  day.setDate(day.getDate() + 7);
  const until = day.toLocaleDateString('nl', { dateStyle: 'long' });
  await expect(page.getByText(`staan de gegevens nog tot ${until}`)).toBeVisible();
});

test('warns an administrator when a backup fails', async ({ page, problems }) => {
  // A file where the folder should be, like a disk that cannot be written.
  const folder = join(DATA_DIR, 'backups');
  rmSync(folder, { recursive: true });
  writeFileSync(folder, '');
  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: 'Nu een back-up maken' }).click();
  await expect(page.getByText('De back-up is mislukt.')).toBeVisible();
  await page.getByRole('link', { name: 'Klanten' }).click();
  await expect(page.getByText('De dagelijkse back-up is mislukt')).toBeVisible();
  expect(problems.splice(0).length).toBeGreaterThan(0);

  rmSync(folder);
  await page.getByRole('link', { name: 'Bekijk de back-ups' }).click();
  await page.getByRole('button', { name: 'Nu een back-up maken' }).click();
  await expect(page.getByText('De back-up is gemaakt.')).toBeVisible();
  await page.getByRole('link', { name: 'Klanten' }).click();
  await expect(page.getByRole('heading', { name: 'Klanten' })).toBeVisible();
  await expect(page.getByText('De dagelijkse back-up is mislukt')).toHaveCount(0);
});

/** A square of 8 by 8 pixels, drawn by the browser. */
async function pictureFrom(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    canvas.getContext('2d')?.fillRect(0, 0, 8, 8);
    return canvas.toDataURL('image/png');
  });
  return Buffer.from(url.split(',')[1] ?? '', 'base64');
}
