import type { Page } from '@playwright/test';
import type { SolvedFinding } from '@rackplanner/core';
import {
  copyOfDemo,
  details,
  dossierOf,
  drawingOf,
  expect,
  notice,
  openApp,
  syncStatus,
  test,
} from './helpers.ts';

const saved = (page: Page) => expect(syncStatus(page)).toHaveText('Opgeslagen');
const finding = (page: Page, title: string | RegExp) => page.locator('.finding').filter({ hasText: title });
const status = (page: Page) => page.locator('.checks-page').getByLabel('Status');
const openPorts = async (page: Page, device: string) => {
  await page.getByRole('link', { name: 'Poorten' }).click();
  await page.locator('.port-tools').getByLabel('Apparaat').selectOption({ label: device });
};

test('adds a VLAN and sets it on several ports at once', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'VLANS');
  await openApp(page, { view: 'vlans', code: 'VLANS' });
  const dialog = page.getByRole('dialog');
  const add = async (vid: string, name: string, subnet: string) => {
    await page.getByRole('button', { name: 'VLAN toevoegen' }).first().click();
    await dialog.getByLabel('Nummer').fill(vid);
    await dialog.getByRole('textbox', { name: 'Naam' }).fill(name);
    await dialog.getByLabel('Doel').selectOption('guest');
    await dialog.getByLabel('Subnet').fill(subnet);
    await dialog.getByRole('button', { name: 'VLAN toevoegen' }).click();
  };
  await add('60', 'Gasten', '192.0.2.300/24');
  // The browser points at the field with the mistake and sends nothing.
  await expect(dialog.getByLabel('Subnet')).toHaveJSProperty('validity.customError', true);
  await dialog.getByLabel('Subnet').fill('192.0.2.128/25');
  await dialog.getByRole('button', { name: 'VLAN toevoegen' }).click();
  await expect(details(page).getByRole('heading', { name: '60 Gasten' })).toBeVisible();
  await add('60', 'Nog een', '');
  await expect(notice(page)).toContainText('VLAN 60 bestaat al');
  await dialog.getByRole('button', { name: 'Annuleer' }).click();

  await openPorts(page, 'SW5');
  await page.getByLabel('Kies Port 9', { exact: true }).click();
  await page.getByLabel('Kies Port 12', { exact: true }).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Stel 4 poorten in' }).click();
  await dialog.getByLabel('Status').selectOption({ label: 'aan' });
  await dialog.getByLabel('Modus').selectOption({ label: 'access' });
  await dialog.getByRole('combobox', { name: 'VLAN', exact: true }).selectOption({ label: '60 Gasten' });
  await dialog.getByRole('button', { name: 'Opslaan' }).click();
  await expect(notice(page)).toContainText('4 poorten');
  await saved(page);
  const dossier = await dossierOf(page, 'VLANS');
  const vlan = dossier.vlans.find((v) => v.vid === 60);
  expect(vlan).toMatchObject({ name: 'Gasten', purpose: 'guest', subnet: '192.0.2.128/25' });
  const configs = dossier.portConfigs.filter((c) => c.nativeVlanId === vlan?.id);
  expect(configs).toHaveLength(4);
  for (const config of configs)
    expect(config).toMatchObject({ adminState: 'on', mode: 'access', poe: 'unknown' });

  // One undo takes all four back.
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await saved(page);
  expect((await dossierOf(page, 'VLANS')).portConfigs.some((c) => c.nativeVlanId === vlan?.id)).toBe(false);
});

test('copies the settings of a port to others, without the description', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'COPY');
  await openApp(page, { view: 'vlans', code: 'COPY' });
  await openPorts(page, 'SW5');
  await page.getByRole('button', { name: 'Port 5', exact: true }).click();
  await expect(details(page)).toContainText('20 Kantoor');
  await details(page).getByRole('button', { name: 'Kopieer instellingen' }).click();
  await page.getByLabel('Kies Port 11', { exact: true }).click();
  await page.getByLabel('Kies Port 12', { exact: true }).click();
  await page.locator('.port-tools').getByRole('button', { name: 'Plak die van SW5 · Port 5' }).click();
  await saved(page);
  const { devices, ports, portConfigs } = await dossierOf(page, 'COPY');
  const sw5 = devices.find((d) => d.name === 'SW5');
  const config = (name: string) => {
    const port = ports.find((p) => p.deviceId === sw5?.id && p.name === name);
    return portConfigs.find((c) => c.portId === port?.id);
  };
  const { portId: _, description, ...settings } = config('Port 5') ?? {};
  expect(description).not.toBe('');
  expect(config('Port 11')).toMatchObject({ ...settings, description: '' });
  expect(config('Port 12')).toMatchObject({ ...settings, description: '' });
});

test('accepts a finding with a reason, and remembers what was solved', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'FIND');
  await openApp(page, { view: 'checks', code: 'FIND' });
  await expect(page.locator('.checks-page')).toContainText('Er is niets gescand');
  await expect(finding(page, 'IP-adres 198.51.100.34 komt 2 keer voor')).toBeVisible();

  const trunk = finding(page, 'SW3 · SFP+ 16: trunk laat alle VLANs toe');
  await trunk.getByRole('button', { name: 'Accepteer met reden' }).click();
  await trunk.getByLabel('Waarom mag dit zo blijven?').fill('Wachtwoord: geheim123');
  await expect(trunk.getByRole('alert')).toContainText('wachtwoord');
  await trunk.getByLabel('Waarom mag dit zo blijven?').fill('Alleen SW4 hangt hierachter');
  await trunk.getByRole('button', { name: 'Accepteer', exact: true }).click();
  await expect(trunk).toHaveCount(0);
  await status(page).selectOption('accepted');
  await expect(trunk).toContainText('Alleen SW4 hangt hierachter');
  await expect(trunk).toContainText('Geaccepteerd door Testgebruiker');
  await saved(page);
  await trunk.getByRole('button', { name: 'Weer openen' }).click();
  await expect(trunk).toHaveCount(0);

  // From a finding straight to the ports it is about, already ticked.
  await status(page).selectOption('open');
  await expect(trunk).toHaveCount(1);
  await finding(page, 'SW5: ongebruikte poorten die aanstaan (2)')
    .getByRole('button', { name: 'Poorten instellen' })
    .click();
  await page.getByRole('button', { name: 'Stel 2 poorten in' }).click();
  await page.getByRole('dialog').getByLabel('Status').selectOption({ label: 'uit' });
  await page.getByRole('dialog').getByRole('button', { name: 'Opslaan' }).click();
  await saved(page);
  await page.getByRole('link', { name: 'Controles' }).click();
  await expect(finding(page, 'ongebruikte poorten die aanstaan')).toHaveCount(0);
  await status(page).selectOption('solved');
  await expect(finding(page, 'SW5: ongebruikte poorten die aanstaan')).toContainText(
    'Opgelost door Testgebruiker',
  );
  const response = await page.request.get(`/api${await drawingOf(page, 'FIND')}/solved`);
  expect(((await response.json()) as SolvedFinding[]).map((s) => s.finding.code)).toEqual(['unused_on']);
});

test('lists what still has to be found out, per rack and for the customer', async ({ page }) => {
  await openApp(page, { view: 'checks' });
  await page.getByRole('link', { name: 'Nog uit te zoeken' }).click();
  const section = (name: RegExp) => page.locator('.checks-page section').filter({ hasText: name });
  await expect(section(/Poorten: aan of uit/).getByRole('button', { name: 'SW4 · Port 3' })).toBeVisible();
  await expect(section(/uiteinde/).getByRole('button', { name: 'V-108' })).toBeVisible();
  await page.locator('.checks-page').getByLabel('Rack').selectOption({ label: 'MG-01' });
  await expect(page.getByRole('button', { name: 'SW4 · Port 3' })).toHaveCount(0);
  await section(/uiteinde/)
    .getByRole('button', { name: 'V-108' })
    .click();
  await expect(details(page).getByRole('heading', { name: 'V-108' })).toBeVisible();
  await expect(details(page)).toContainText('PP3');
});

test('filters the cables and the rack, and finds a VLAN', async ({ page }) => {
  await openApp(page, { view: 'cables' });
  const { cables, endpoints } = await dossierOf(page, 'VL');
  const count = page.locator('.count');
  await expect(count).toHaveText(`${cables.length} / ${cables.length}`);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const fields = page.getByRole('group', { name: 'Filter' });
  await fields.getByLabel('VLAN').selectOption({ label: '40 Cameras' });
  await expect(count).not.toHaveText(`${cables.length} / ${cables.length}`);
  const cameras = endpoints.filter((e) => e.kind === 'camera').length;
  expect(cameras).toBeGreaterThan(0);
  await fields.getByLabel('Status').selectOption({ label: 'aangesloten' });
  await fields.getByLabel('VLAN').selectOption('');
  const connected = cables.filter((c) => c.status === 'connected').length;
  await expect(count).toHaveText(`${connected} / ${cables.length}`);

  // The filter stays when the rack opens, and a selection goes before it.
  await fields.getByLabel('Status').selectOption('');
  await fields.getByLabel('Alleen problemen').check();
  await page.getByRole('link', { name: 'Rack', exact: true }).click();
  await expect(page.locator('.filter-line')).toContainText('alleen problemen');
  await expect(page.locator('.elevation svg.has-highlight, .elevation .has-highlight').first()).toBeVisible();
  await page.locator('.pane--plan').getByRole('button', { name: 'SW1', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.filter-line')).toContainText('De selectie gaat voor');
  await page.getByRole('button', { name: 'Wis filter' }).click();
  await expect(page.locator('.filter-line')).not.toContainText('alleen problemen');

  await page.getByRole('button', { name: 'Zoeken' }).click();
  await page.keyboard.type('Cameras');
  await page.getByRole('option', { name: /40 Cameras/ }).click();
  await expect(details(page).getByRole('heading', { name: '40 Cameras' })).toBeVisible();
  await details(page).getByRole('button', { name: 'Toon in 3D' }).click();
  await expect(page.locator('.elevation .has-highlight').first()).toBeVisible();
});
