import type { Page } from '@playwright/test';
import { copyOfDemo, details, expect, notice, openApp, portId, syncStatus, test } from './helpers.ts';

const map = (page: Page) => page.getByRole('region', { name: 'Overzicht' });
const saved = (page: Page) => expect(syncStatus(page)).toHaveText('Opgeslagen');

test('records a new customer with a first rack, and removes it again', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Klant toevoegen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Naam').fill('Voorbeeldgarage');
  await dialog.getByLabel('Korte code').fill('VG');
  await dialog.getByLabel('Interne notities').fill('wachtwoord: Welkom123!');
  await expect(dialog).toContainText('Dit lijkt een wachtwoord of sleutel');
  await dialog.getByLabel('Interne notities').fill('Eerst bellen.');
  await dialog.getByRole('button', { name: 'Klant toevoegen' }).click();
  await expect(details(page)).toContainText('Deze tekening is nog leeg');

  await details(page).getByRole('button', { name: 'Rack toevoegen' }).click();
  await dialog.getByLabel('Naam van de locatie').fill('Werkplaats');
  await dialog.getByLabel('Naam van de ruimte').fill('Meterkast');
  await dialog.getByLabel('Naam van het rack').fill('MK-01');
  await dialog.getByRole('button', { name: '9U', exact: true }).click();
  // No size is filled in by the app, and a rack without sizes is not accepted.
  await expect(dialog.getByLabel('Tussen de stijlen (mm)')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Rack toevoegen' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Tussen de stijlen (mm)').fill('400');
  await dialog.getByLabel('Breedte (mm)').fill('600');
  await dialog.getByLabel('Buitendiepte (mm)').fill('450');
  await dialog.getByRole('button', { name: 'Rack toevoegen' }).click();
  await expect(dialog).toBeHidden();
  await expect(notice(page)).toContainText('MK-01 is toegevoegd');
  await expect(map(page).getByRole('button', { name: /MK-01/ })).toBeVisible();

  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(map(page).getByRole('button', { name: /MK-01/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Opnieuw' }).click();
  await map(page).getByRole('button', { name: /MK-01/ }).press('Enter');
  await details(page).getByRole('button', { name: 'Open rack' }).click();
  await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });
  await saved(page);

  await page.getByRole('link', { name: 'Voorbeeldgarage' }).click();
  await page.getByRole('button', { name: 'Klant verwijderen' }).click();
  const confirm = dialog.getByRole('button', { name: 'Klant verwijderen' });
  await dialog.getByLabel(/Typ Voorbeeldgarage/).fill('voorbeeld');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Typ Voorbeeldgarage/).fill('Voorbeeldgarage');
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Klanten' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Voorbeeldgarage' })).toHaveCount(0);
});

test('connects a cable to another rack', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'LINK');
  await openApp(page, { code: 'LINK' });
  await page.locator(`[data-port="${await portId(page, 'GW1', 'lan:3', 'LINK')}"]`).click();
  const panel = details(page);
  await panel.getByRole('button', { name: 'Kabel aansluiten' }).click();
  // A port that is taken cannot be the other end.
  await page.locator(`[data-port="${await portId(page, 'SW1', 'copper:1', 'LINK')}"]`).click();
  await expect(notice(page)).toContainText('al in gebruik');
  await page.getByLabel('Kies rack').selectOption('SR-02');
  await page.getByRole('button', { name: 'Draai kast' }).click();
  await page.locator(`[data-port="${await portId(page, 'SW4', 'copper:5', 'LINK')}"]`).click();
  await expect(panel).toContainText('SR-02: SW4');
  await expect(panel.getByLabel('Soort')).toHaveValue('cat6');
  await panel.getByLabel('Label').fill('T-900');
  await panel.getByRole('button', { name: 'Sluit aan' }).click();
  await expect(panel.locator('.step').filter({ hasText: 'T-900' })).toBeVisible();

  await page.getByRole('link', { name: 'Overzicht' }).click();
  const link = map(page).getByRole('button', { name: /SR-01 – SR-02/ });
  await expect(link).toHaveAccessibleName(/2× DAC, 1× Cat 6/);
  await link.press('Enter');
  await expect(panel.getByRole('button', { name: /T-900/ })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(map(page).getByRole('button', { name: /SR-01 – SR-02/ })).toHaveAccessibleName(/2× DAC$/);
  await saved(page);
});

test('jumps to the other rack along a fibre', async ({ page }) => {
  await openApp(page);
  await page.getByLabel('Kies rack').selectOption('SR-02');
  await page.locator(`[data-port="${await portId(page, 'SW3', 'sfp:9')}"]`).click();
  const label = page.locator('.scene-label--exit span').filter({ hasText: 'MG-01' });
  await expect(label).toBeVisible();
  await label.click();
  await expect(page.getByLabel('Kies rack').locator('option:checked')).toHaveText('MG-01');
  // The path itself stays the same: from one switch to the other.
  for (const name of ['SW3SFP+ 9', 'SW5SFP+ 25']) {
    await expect(details(page).locator('.step').filter({ hasText: name })).toBeVisible();
  }
  await expect(page.getByRole('group', { name: 'MG-01, Voorkant' })).toBeVisible();
});

const move = async (page: Page, device: string, u: string) => {
  await page.getByRole('button', { name: device, exact: true }).focus();
  await page.keyboard.press('Enter');
  await details(page).getByLabel('Positie').fill(u);
  await details(page).getByRole('button', { name: 'Verplaats' }).click();
};

test('shows both sides when someone else changed the same rack', async ({ page, context, problems }) => {
  await copyOfDemo(page, 'VBB', 'BOTH');
  await openApp(page, { code: 'BOTH' });
  const colleague = await context.newPage();
  await openApp(colleague, { code: 'BOTH' });
  await move(colleague, 'PDU1', '4');
  await saved(colleague);

  await move(page, 'GW1', '7');
  const dialog = page.getByRole('dialog', { name: 'Iemand anders was je voor' });
  await expect(dialog).toContainText('PDU1');
  await expect(dialog).toContainText('GW1');
  await dialog.getByRole('button', { name: 'Mijn wijzigingen alsnog toepassen' }).click();
  await saved(page);
  await colleague.reload();
  await colleague.getByRole('button', { name: 'GW1', exact: true }).focus();
  await colleague.keyboard.press('Enter');
  await expect(details(colleague).getByLabel('Positie')).toHaveValue('7');
  await colleague.getByRole('button', { name: 'PDU1', exact: true }).focus();
  await colleague.keyboard.press('Enter');
  await expect(details(colleague).getByLabel('Positie')).toHaveValue('4');
  // The browser itself writes the refused request to the console.
  expect(problems.splice(0).every((text) => text.includes('409'))).toBe(true);
});

test('keeps changes while there is no connection, also after a reload', async ({ page, problems }) => {
  // Storing something can take a while. Until then the page must not say that it is waiting safely.
  await page.addInitScript(() => {
    const { open } = IDBFactory.prototype;
    IDBFactory.prototype.open = function (...args) {
      const real = open.apply(this, args);
      const slow = { onupgradeneeded: null, onsuccess: null, onerror: null } as unknown as IDBOpenDBRequest;
      Object.defineProperty(slow, 'result', { get: () => real.result });
      real.onupgradeneeded = (event) => slow.onupgradeneeded?.(event);
      real.onsuccess = (event) => setTimeout(() => slow.onsuccess?.(event), 700);
      return slow;
    };
  });
  await copyOfDemo(page, 'VBB', 'WAIT');
  await openApp(page, { code: 'WAIT' });
  await page.route('**/commands', (route) => route.abort());
  await move(page, 'GW1', '7');
  await expect(syncStatus(page)).toHaveText('Wacht op verbinding (1)');
  await move(page, 'PDU1', '4');
  await expect(syncStatus(page)).toHaveText('Wacht op verbinding (2)');
  await page.reload();
  await expect(syncStatus(page)).toHaveText('Wacht op verbinding (2)');
  await page.unroute('**/commands');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await saved(page);
  await page.reload();
  await page.getByRole('button', { name: 'GW1', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(details(page).getByLabel('Positie')).toHaveValue('7');
  expect(problems.splice(0).every((text) => text.includes('ERR_FAILED'))).toBe(true);
});

test('says so when the browser cannot keep waiting changes', async ({ page, problems }) => {
  await copyOfDemo(page, 'VBB', 'OPEN');
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new Error('no storage');
    };
  });
  await openApp(page, { code: 'OPEN' });
  await page.route('**/commands', (route) => route.abort());
  await move(page, 'GW1', '7');
  await expect(syncStatus(page)).toHaveText('Wacht op verbinding (1), laat dit tabblad open');
  // The browser asks before it closes the page, because that would lose the change.
  const asked = new Promise<string>((resolve) => {
    page.once('dialog', async (dialog) => {
      resolve(dialog.type());
      await dialog.dismiss();
    });
  });
  await page.close({ runBeforeUnload: true });
  expect(await asked).toBe('beforeunload');
  await page.unroute('**/commands');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await saved(page);
  expect(problems.splice(0).every((text) => text.includes('ERR_FAILED'))).toBe(true);
});
