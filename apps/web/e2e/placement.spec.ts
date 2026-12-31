import { copyOfDemo, details, expect, notice, openApp, syncStatus, test } from './helpers.ts';

test('refuses a UPS that is too deep, accepts a shorter one, moves and removes it', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'PLACE');
  await openApp(page, { code: 'PLACE' });
  await page.getByRole('button', { name: 'Draai kast' }).click();
  // GW1 hangs in front at U34: 285 mm deep plus 100 mm for cables.
  await page.getByRole('button', { name: 'U34, Achterkant' }).click({ position: { x: 8, y: 8 } });
  const panel = details(page);
  await expect(panel).toContainText('Vrije diepte: 355 mm');
  await expect(panel.getByRole('button', { name: /^UPS 2U, 480 mm/ })).toHaveCount(0);
  await panel.getByLabel('Toon ook wat niet past').check();
  await expect(panel.getByRole('button', { name: /^UPS 2U, 480 mm/ })).toBeDisabled();
  await expect(panel).toContainText('Te diep samen met GW1');

  await panel.getByRole('button', { name: /^UPS 2U, 300 mm/ }).click();
  await panel.getByLabel('Naam van het apparaat').fill('UPS-TEST');
  await panel.getByRole('button', { name: 'Plaats', exact: true }).click();
  await expect(notice(page)).toContainText('UPS-TEST is geplaatst');
  await expect(panel.getByRole('heading', { name: 'UPS-TEST' })).toBeVisible();
  await expect(panel).toContainText('U34-35');

  // Occupied by UPS1.
  await panel.getByLabel('Positie').fill('37');
  await expect(panel).toContainText('al bezet door UPS1');
  await expect(panel.getByRole('button', { name: 'Verplaats' })).toBeDisabled();
  await panel.getByLabel('Positie').fill('20');
  await panel.getByRole('button', { name: 'Verplaats' }).click();
  await expect(panel).toContainText('U20-21');

  await expect(syncStatus(page)).toHaveText('Opgeslagen');
  await page.reload();
  await page.getByRole('button', { name: 'Draai kast' }).click();
  await page.getByRole('button', { name: 'UPS-TEST' }).click();
  await panel.getByRole('button', { name: 'Verwijder' }).click();
  await expect(notice(page)).toContainText('UPS-TEST is verwijderd');
  await expect(page.getByRole('button', { name: 'UPS-TEST' })).toHaveCount(0);
});

test('asks before removing a device that still has cables', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'SW1', exact: true }).focus();
  await page.keyboard.press('Enter');
  const panel = details(page);
  await panel.getByRole('button', { name: 'Verwijder' }).click();
  await expect(panel.getByRole('alert')).toContainText('28 kabels');
  await panel.getByRole('button', { name: 'Annuleer' }).click();
  await expect(panel.getByRole('heading', { name: 'SW1' })).toBeVisible();
});
