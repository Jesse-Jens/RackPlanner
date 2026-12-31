import type { Page } from '@playwright/test';
import { copyOfDemo, details, expect, notice, openApp, syncStatus, test } from './helpers.ts';

const saved = (page: Page) => expect(syncStatus(page)).toHaveText('Opgeslagen');
const sections = (page: Page) => page.getByRole('navigation', { name: 'Onderdelen' });
const list = (page: Page) => page.getByRole('region', { name: 'Verschillen' });
const badge = (page: Page) => page.getByRole('heading', { level: 1 }).locator('.tag');

/** Moves a device with the form next to the drawing. */
async function move(page: Page, device: string, u: string): Promise<void> {
  await page.getByRole('button', { name: device, exact: true }).focus();
  await page.keyboard.press('Enter');
  await details(page).getByLabel('Positie').fill(u);
  await details(page).getByRole('button', { name: 'Verplaats' }).click();
}

async function createDesign(page: Page, name: string): Promise<void> {
  await sections(page).getByRole('link', { name: 'Ontwerp' }).click();
  await page.getByRole('button', { name: 'Ontwerp maken' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ontwerp maken' });
  await dialog.getByRole('textbox', { name: 'Naam' }).fill(name);
  await dialog.getByRole('button', { name: 'Ontwerp maken' }).click();
  await expect(badge(page)).toHaveText('Ontwerp');
}

test('shows what a design changes, in a list, in 3D and as materials', async ({ page }) => {
  await openApp(page, { view: 'map' });
  await sections(page).getByRole('link', { name: 'Ontwerp' }).click();
  await page.getByRole('link', { name: 'Uitbreiding 2e verdieping' }).click();
  await expect(badge(page)).toHaveText('Ontwerp');
  await sections(page).getByRole('link', { name: 'Ontwerp' }).click();
  await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.scene-label')).toHaveText(['↔ SRV1', '+ PP4', '+ SW6', '+ UPS3']);

  await list(page)
    .getByRole('button', { name: /^verplaatst/ })
    .click();
  await expect(list(page).locator('.change')).toHaveCount(2);
  const server = list(page).getByRole('button', { name: /^SRV1/ });
  await expect(server).toContainText('U20, voorste stijlen → SR-02, U28');
  await server.click();
  await expect(server).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.scene-label')).toHaveText(['↔ SRV1']);

  // Something that was removed is only in the current situation, and the view goes there by itself.
  await list(page)
    .getByRole('button', { name: /^verwijderd/ })
    .click();
  await list(page)
    .getByRole('button', { name: /^A-026/ })
    .click();
  await expect(list(page)).toContainText('niet in 3D te zien');
  await list(page).getByRole('button', { name: /^Alle/ }).click();
  await list(page).getByRole('button', { name: /^SW6/ }).click();
  await expect(page.getByRole('button', { name: 'Nieuw', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await list(page).getByRole('button', { name: 'Open in het ontwerp' }).click();
  await expect(details(page).getByRole('heading', { name: 'SW6' })).toBeVisible();

  await sections(page).getByRole('link', { name: 'Ontwerp' }).click();
  await page.getByRole('link', { name: 'Materiaal' }).click();
  const row = page.getByRole('row', { name: /^Switch 24x RJ45/ });
  await expect(row.getByRole('cell')).toHaveText([/^Switch 24x/, '1', '–', '4']);
  await expect(page.getByRole('row', { name: /^Server 2U/ })).toHaveCount(0);
  await page.getByLabel('Toon ook wat hetzelfde blijft').check();
  await expect(page.getByRole('row', { name: /^Server 2U/ })).toBeVisible();
});

test('a design takes the place of the current drawing, after a look at what it misses', async ({
  page,
  context,
  problems,
}) => {
  await copyOfDemo(page, 'VBB', 'DESIGN');
  await openApp(page, { code: 'DESIGN' });
  await createDesign(page, 'Verbouwing');
  await sections(page).getByRole('link', { name: 'Rack', exact: true }).click();
  await move(page, 'GW1', '7');
  await saved(page);
  await sections(page).getByRole('link', { name: 'Ontwerp' }).click();
  await expect(list(page).locator('.change')).toHaveCount(1);
  await expect(page.locator('.missed')).toHaveCount(0);

  // Meanwhile a colleague changes something in the current drawing.
  const colleague = await context.newPage();
  await openApp(colleague, { code: 'DESIGN' });
  await expect(badge(colleague)).toHaveCount(0);
  await move(colleague, 'PDU1', '4');
  await saved(colleague);
  await page.getByRole('button', { name: 'Ontwerp uitgevoerd' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ontwerp uitgevoerd' });
  const finish = dialog.getByRole('button', { name: 'Maak dit de bestaande tekening' });
  await finish.click();
  await expect(dialog.getByRole('alert')).toContainText('Er is intussen iets gewijzigd');
  await expect(dialog).toContainText('PDU1');
  await expect(finish).toBeDisabled();
  await dialog.getByLabel(/Ik heb deze wijzigingen gezien/).check();
  await finish.click();
  await expect(notice(page)).toContainText('Verbouwing is nu de bestaande tekening.');
  await expect(badge(page)).toHaveCount(0);
  await page.getByText('Archief (1)').click();
  await expect(page.getByRole('link', { name: 'Test', exact: true })).toBeVisible();

  // The colleague still has the old drawing open and hears why it cannot be saved.
  await move(colleague, 'PDU1', '5');
  const late = colleague.getByRole('dialog', { name: 'Deze tekening staat nu in het archief' });
  await expect(late).toContainText('PDU1');
  await late.getByRole('button', { name: 'Mijn wijzigingen weggooien' }).click();
  await expect(badge(colleague)).toHaveText('Archief');
  await expect(sections(colleague).getByRole('link', { name: 'Invoeren' })).toHaveCount(0);
  await expect(colleague.getByRole('button', { name: 'Ongedaan maken' })).toHaveCount(0);
  // The browser itself writes the refused requests to the console.
  expect(problems.splice(0).every((text) => text.includes('409'))).toBe(true);
});

test('designs can be renamed and put in the archive from the customer file', async ({ page }) => {
  await copyOfDemo(page, 'VBB', 'FILE');
  await openApp(page, { code: 'FILE' });
  await createDesign(page, 'Eerste idee');
  await page.getByRole('heading', { level: 1 }).getByRole('link').click();
  await page.getByRole('button', { name: 'Naam van Eerste idee wijzigen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Naam wijzigen' });
  await dialog.getByRole('textbox', { name: 'Naam' }).fill('Fase 1');
  await dialog.getByRole('button', { name: 'Opslaan' }).click();
  await page.getByRole('button', { name: 'Fase 1 naar archief' }).click();
  await page.getByText('Archief (1)').click();
  await page.getByRole('link', { name: 'Fase 1' }).click();
  await expect(badge(page)).toHaveText('Archief');
  await expect(page.getByText('Alleen lezen')).toBeVisible();
  await page.goBack();
  await page.getByText('Archief (1)').click();
  await page.getByRole('button', { name: 'Fase 1 terughalen' }).click();
  await page.getByRole('link', { name: 'Fase 1' }).click();
  await expect(badge(page)).toHaveText('Ontwerp');
});
