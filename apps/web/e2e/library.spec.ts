import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { copyOfDemo, details, dossierOf, expect, notice, openApp, syncStatus, test } from './helpers.ts';

const form = (page: Page) => page.locator('.builder-form');
const part = (page: Page, ref: string) => page.locator(`[data-part="${ref}"]`);

async function place(page: Page, search: string, model: string | RegExp, name: string): Promise<void> {
  const panel = details(page);
  await panel.getByRole('searchbox').fill(search);
  await panel.getByRole('button', { name: model }).first().click();
  await panel.getByLabel('Naam van het apparaat').fill(name);
  await panel.getByRole('button', { name: 'Plaats', exact: true }).click();
  await expect(notice(page)).toContainText(`${name} is geplaatst`);
}

test('builds a model by hand, places it, and offers a later correction to the device', async ({
  page,
  problems,
}) => {
  await copyOfDemo(page, 'VL', 'LIB');
  await page.goto('/library');
  await page.getByRole('link', { name: 'Nieuw model' }).click();
  await form(page).getByLabel('Merk').fill('Voorbeeldmerk');
  await form(page).getByLabel('Type', { exact: true }).fill('SW-8P-2X');
  const add = form(page).getByLabel('Toevoegen aan de voorkant');
  await add.selectOption('block|rj45');
  await add.selectOption('block|sfp+');
  await expect(page.locator('.builder .port-number')).toHaveCount(10);

  // The depth has to be chosen before the browser lets the form through.
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page).toHaveURL(/\/library\/new$/);
  await form(page).getByLabel('Diepte bekend uit').selectOption('measured');
  await form(page).getByLabel('Diepte (mm)').fill('250');

  // Drag the uplinks onto the copper ports: a draft with a problem. Undo takes that back in one step.
  const uplink = await part(page, 'block:sfp').boundingBox();
  const copper = await part(page, 'block:rj45').boundingBox();
  if (!uplink || !copper) throw new Error('parts are not drawn');
  await page.mouse.move(uplink.x + 6, uplink.y + uplink.height / 2);
  await page.mouse.down();
  await page.mouse.move(copper.x + 40, copper.y + copper.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(form(page)).toContainText('overlappen');
  await expect(page.getByRole('button', { name: 'Opslaan als concept' })).toBeVisible();
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(form(page)).not.toContainText('overlappen');

  // The keyboard does the same as the mouse.
  const offset = form(page).getByLabel('Naar rechts (mm)');
  const before = Number(await offset.inputValue());
  await part(page, 'block:sfp').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(offset).toHaveValue(String(before + 11));
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(notice(page)).toContainText('SW-8P-2X is opgeslagen');
  await expect(page).not.toHaveURL(/\/new$/);
  const address = page.url();

  await openApp(page, { code: 'LIB' });
  await page.getByRole('button', { name: 'U20, Voorkant' }).click({ position: { x: 8, y: 8 } });
  await place(page, 'sw-8p', /SW-8P-2X/, 'EIGEN');
  await expect(details(page)).toContainText('0 / 10');
  await expect(syncStatus(page)).toHaveText('Opgeslagen');

  // A model that is in a rack stays, and a change to it does not reach the rack by itself.
  await page.goto(address);
  await page.getByRole('button', { name: 'Verwijder', exact: true }).click();
  await page.getByRole('alert').getByRole('button', { name: 'Verwijder' }).click();
  await expect(form(page)).toContainText('zit nog in een rack');
  expect(problems.splice(0)).toEqual([expect.stringContaining('409')]);
  await form(page)
    .getByRole('button', { name: /^8x RJ45/ })
    .click();
  await form(page).getByLabel('Aantal').fill('12');
  await part(page, 'block:sfp').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(notice(page)).toContainText('opgeslagen');

  await openApp(page, { code: 'LIB' });
  await page.getByRole('button', { name: 'EIGEN', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(details(page)).toContainText('0 / 10');
  await details(page).getByRole('button', { name: 'Dit apparaat bijwerken' }).click();
  await expect(details(page)).toContainText('0 / 14');
  await expect(details(page).getByRole('button', { name: 'Dit apparaat bijwerken' })).toHaveCount(0);
});

test('exports a model and imports it again', async ({ page }) => {
  await page.goto('/library?q=crs326');
  await page
    .getByRole('link', { name: /CRS326-24G-2S\+RM/ })
    .first()
    .click();
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exporteer JSON' }).click();
  const file = await (await saving).path();
  const model = JSON.parse(await readFile(file, 'utf8'));
  expect(model).toMatchObject({ schema: 1, vendor: 'MikroTik', layoutStatus: 'approximate' });
  expect(model.source).toContain('mikrotik.com');

  await page.goto('/library/new');
  const open = page.locator('input[type="file"]');
  await open.setInputFiles({
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"schema":1}'),
  });
  await expect(form(page)).toContainText('geen geldig model');
  await open.setInputFiles(file);
  await expect(page.getByRole('heading', { name: /MikroTik CRS326/ })).toBeVisible();
  await expect(form(page).getByLabel('Bron')).toHaveValue(model.source);
  // Undo brings back the empty model.
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(page.getByRole('heading', { name: 'Nieuw model' })).toBeVisible();
});

test('puts an uplink module in a Cisco switch and rescues its cable when it is taken out', async ({
  page,
}) => {
  await copyOfDemo(page, 'VL', 'MOD');
  await openApp(page, { code: 'MOD' });
  const panel = details(page);
  await page.getByRole('button', { name: 'U20, Voorkant' }).click({ position: { x: 8, y: 8 } });
  await place(page, 'c9300-24t', /Catalyst 9300-24T/, 'CORE');
  await panel.getByRole('button', { name: 'Plaats module: Network Module' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /C9300-NM-8X/ })
    .click();
  await expect(notice(page)).toContainText('C9300-NM-8X zit in Network Module');
  await expect(syncStatus(page)).toHaveText('Opgeslagen');

  // Plug a loose cable into the first port of the module.
  const placed = await dossierOf(page, 'MOD');
  const core = placed.devices.find((d) => d.name === 'CORE');
  const port = placed.ports.find((p) => p.deviceId === core?.id && p.modelKey.includes('/'));
  if (!port) throw new Error('the module brought no ports');
  await page.locator(`[data-port="${port.id}"]`).click();
  await panel.getByRole('button', { name: 'Kabel aansluiten' }).click();
  const gateway = placed.devices.find((d) => d.name === 'GW1');
  const used = new Set(placed.cableEnds.map((e) => e.portId));
  const other = placed.ports.find(
    (p) => p.deviceId === gateway?.id && p.portType === 'sfp+' && !used.has(p.id),
  );
  await page.locator(`[data-port="${other?.id}"]`).click();
  await panel.getByRole('button', { name: 'Sluit aan' }).click();
  await expect(notice(page)).toContainText('Kabel aangesloten');
  await expect(syncStatus(page)).toHaveText('Opgeslagen');
  const cables = (await dossierOf(page, 'MOD')).cables.length;

  await page.getByRole('button', { name: 'CORE', exact: true }).focus();
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name: 'Haal eruit: Network Module' }).click();
  const dialog = page.getByRole('dialog', { name: 'Kabels zonder poort' });
  await expect(dialog.getByRole('button', { name: 'Toepassen' })).toBeDisabled();
  await dialog.getByRole('combobox').selectOption({ label: 'Dit uiteinde los laten' });
  await dialog.getByRole('button', { name: 'Toepassen' }).click();
  await expect(notice(page)).toContainText('is weer leeg');
  await expect(syncStatus(page)).toHaveText('Opgeslagen');
  const after = await dossierOf(page, 'MOD');
  expect(after.cables).toHaveLength(cables);
  expect(after.ports.some((p) => p.id === port.id)).toBe(false);
});

test('hangs a power strip beside the rails and puts a small switch on a shelf', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'ZEROU');
  await openApp(page, { code: 'ZEROU' });
  const panel = details(page);
  for (const name of ['PDU-A', 'PDU-B']) {
    await place(page, 'vertical pdu', /^Vertical PDU 16x/, name);
    await page.keyboard.press('Escape');
    await expect(panel.getByRole('button', { name, exact: true })).toBeVisible();
  }
  // Both sides are taken now.
  await panel.getByRole('searchbox').fill('vertical pdu 16x');
  await expect(panel).toContainText('Geen enkel model');
  await page.getByRole('button', { name: 'Draai kast' }).click();
  await expect(page.locator('.device[aria-label="PDU-A"]')).toBeVisible();

  await page.getByRole('button', { name: 'Draai kast' }).click();
  await page.getByRole('button', { name: 'U20, Voorkant' }).click({ position: { x: 8, y: 8 } });
  await place(page, 'legbord', /Shelf 1U/, 'LEGBORD');
  await panel.getByRole('button', { name: 'Zet er iets op' }).click();
  await place(page, 'desktop 8', /Desktop switch 8/, 'KLEIN');
  await expect(syncStatus(page)).toHaveText('Opgeslagen');
  const { devices } = await dossierOf(page, 'ZEROU');
  const shelf = devices.find((d) => d.name === 'LEGBORD');
  expect(devices.find((d) => d.name === 'KLEIN')).toMatchObject({ mount: 'shelf', shelfDeviceId: shelf?.id });
  expect(devices.filter((d) => d.mount === 'vertical_rear').map((d) => d.xMm)).toEqual([-1, 1]);
});
