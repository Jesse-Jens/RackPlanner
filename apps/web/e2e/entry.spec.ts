import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import {
  copyOfDemo,
  details,
  dossierOf,
  drawingOf,
  expect,
  notice,
  openApp,
  portId,
  syncStatus,
  test,
} from './helpers.ts';

const saved = (page: Page) => expect(syncStatus(page)).toHaveText('Opgeslagen');
const port = async (page: Page, device: string, key: string, code: string) =>
  page.locator(`.pane--plan [data-port="${await portId(page, device, key, code)}"]`);

/** Pastes text the way a spreadsheet does. */
const paste = (cell: Locator, text: string) =>
  cell.evaluate((element, data) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', data);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);

/** Drags with the mouse to the middle of a rack unit in the elevation. */
async function dragTo(page: Page, from: Locator, u: number, release = true) {
  const start = await from.boundingBox();
  const end = await page
    .locator('.pane--plan')
    .getByRole('button', { name: `U${u}, Voorkant` })
    .boundingBox();
  if (!start || !end) throw new Error('Nothing to drag');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 100, end.y + 40, { steps: 4 });
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 4 });
  if (release) await page.mouse.up();
}

test('records the reference cabinet: gateway, switch, panel and 24 endpoints', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Klant toevoegen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Naam').fill('Voorbeeldkantoor');
  await dialog.getByLabel('Korte code').fill('REF');
  await dialog.getByRole('button', { name: 'Klant toevoegen' }).click();
  await details(page).getByRole('button', { name: 'Rack toevoegen' }).click();
  await dialog.getByLabel('Naam van de locatie').fill('Kantoor');
  await dialog.getByLabel('Naam van de ruimte').fill('Serverruimte');
  await dialog.getByLabel('Naam van het rack').fill('SR-01');
  await dialog.getByRole('button', { name: '12U', exact: true }).click();
  await dialog.getByLabel('Tussen de stijlen (mm)').fill('700');
  await dialog.getByLabel('Breedte (mm)').fill('600');
  await dialog.getByLabel('Buitendiepte (mm)').fill('800');
  await dialog.getByRole('button', { name: 'Rack toevoegen' }).click();
  await page.getByRole('link', { name: 'Rack', exact: true }).click();
  await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });

  const panel = details(page);
  for (const [model, u, name] of [
    ['Gateway 8x RJ45, 2x SFP+', 12, 'GW1'],
    ['Switch 24x RJ45, 4x SFP+', 10, 'SW1'],
    ['Patch panel 24x RJ45', 8, 'PP1'],
  ] as const) {
    await page.keyboard.press('Escape');
    await panel.getByLabel('Zoek op merk of type').fill(model);
    await dragTo(page, panel.getByRole('button', { name: model }).first(), u);
    await expect(panel.getByRole('heading', { name })).toBeVisible();
    await expect(panel).toContainText(`U${u}`);
  }

  await (await port(page, 'GW1', 'lan:1', 'REF')).click();
  await page.keyboard.press('c');
  await (await port(page, 'SW1', 'copper:24', 'REF')).click();
  await panel.getByRole('button', { name: 'Sluit aan' }).click();

  await page.getByRole('link', { name: 'Invoeren' }).click();
  // Port 24 of the switch goes to the gateway, so the last line has no patch cable yet.
  const example = await readFile(`${import.meta.dirname}/../../../docs/examples/endpoints.csv`, 'utf8');
  await paste(page.getByRole('textbox', { name: 'Patchpaneel 1', exact: true }), example);
  await page.getByRole('button', { name: 'Sla 24 regels op' }).click();
  await expect(notice(page)).toContainText('24 regels opgeslagen');
  await saved(page);

  const dossier = await dossierOf(page, 'REF');
  expect(dossier.rooms).toHaveLength(2);
  expect(dossier.endpoints).toHaveLength(48);
  expect(dossier.cables).toHaveLength(24 + 24 + 23 + 1);

  // Everything of the table is one step.
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await saved(page);
  expect((await dossierOf(page, 'REF')).endpoints).toHaveLength(0);
  await page.getByRole('button', { name: 'Opnieuw' }).click();
  await page.getByRole('button', { name: 'Zoeken' }).click();
  await page.keyboard.type('PC-17');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { name: 'PC-17' })).toBeVisible();
  for (const stop of ['WCD-17', 'PP1', 'SW1', 'GW1']) await expect(panel).toContainText(stop);
});

test('patches a range of ports with a preview', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'BULK');
  await openApp(page, { view: 'rack', code: 'BULK' });
  const before = (await dossierOf(page, 'BULK')).cables.length;
  await page.locator('.pane--plan').getByRole('button', { name: 'SW1', exact: true }).focus();
  await page.keyboard.press('Enter');
  await details(page).getByRole('button', { name: 'Bulk patchen' }).click();
  const group = (name: string) => page.getByRole('group', { name });
  await expect(group('Van').getByLabel('Apparaat').locator('option:checked')).toHaveText('SW1');
  await group('Van').getByLabel('Apparaat').selectOption({ label: 'SW5' });
  await group('Naar').getByLabel('Apparaat').selectOption({ label: 'PP3' });
  await group('Kabels').getByLabel('Eerste label').fill('B-09');
  const preview = page.getByRole('table', { name: 'Voorbeeld' });
  await expect(preview.getByRole('row').nth(1)).toContainText('B-09');
  await expect(preview.getByRole('row').nth(2)).toContainText('B-10');
  const button = page.getByRole('button', { name: /Sluit \d+ kabels aan/ });
  const count = Number(/\d+/.exec((await button.textContent()) ?? '')?.[0]);
  expect(count).toBeGreaterThan(1);
  await button.click();
  await expect(notice(page)).toContainText(`${count} kabels aangesloten`);
  await saved(page);
  const after = await dossierOf(page, 'BULK');
  expect(after.cables).toHaveLength(before + count);
  const cable = after.cables.find((c) => c.label === 'B-09');
  expect(cable?.lengthMm).toBeGreaterThan(100);
});

test('keeps lines with a mistake in the table and says what is wrong', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'WRONG');
  await openApp(page, { view: 'entry', code: 'WRONG' });
  const cell = (name: string) => page.getByRole('textbox', { name, exact: true });
  await cell('Patchpaneel 1').fill('PP3');
  await cell('Poort 1').fill('99');
  await cell('Wandcontactdoos 1').fill('WCD-X');
  await expect(page.getByRole('row', { name: /WCD-X|Poort bestaat|bestaat niet/ })).toContainText(
    'Deze poort bestaat niet',
  );
  await expect(cell('Poort 1')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Sla 0 regels op' })).toBeDisabled();
  // Leaving the page asks first, because the lines were not saved.
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('link', { name: 'Endpoints' }).click();
  await expect(cell('Poort 1')).toHaveValue('99');
  await cell('Poort 1').fill('');
  await page.getByLabel('Zet vrije poorten klaar van').selectOption({ index: 1 });
  await expect(cell('Patchpaneel 3')).not.toHaveValue('');
});

test('moves a device by dragging and by keyboard, and refuses an occupied place', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'DRAG');
  await openApp(page, { code: 'DRAG' });
  const panel = details(page);
  const plan = page.locator('.pane--plan');
  const device = plan.getByRole('button', { name: 'GW1', exact: true });
  await dragTo(page, device, 39, false);
  await expect(page.locator('.drag-ghost')).toContainText('al bezet door SW1');
  await page.mouse.up();
  await expect(notice(page)).toContainText('GW1 past daar niet');
  await dragTo(page, device, 30);
  await expect(notice(page)).toContainText('GW1 is verplaatst');
  await expect(panel).toContainText('U30');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(panel).toContainText('U31');
  await page.keyboard.press('Control+z');
  await expect(panel).toContainText('U30');
  await page.keyboard.press('d');
  await expect(panel.getByRole('heading', { name: /GW1/ })).not.toHaveText('GW1');
  await saved(page);
});

test('searches everything of the customer and shows the shortcuts', async ({ page }) => {
  await openApp(page, { view: 'map' });
  await page.keyboard.press('/');
  const dialog = page.getByRole('dialog');
  const box = dialog.getByRole('combobox');
  await expect(box).toBeFocused();
  await box.fill('SW1 12');
  await expect(dialog.getByRole('option').first()).toContainText('SW1');
  await box.fill('bestaat-niet');
  await expect(dialog.getByRole('status')).toHaveText('Niets gevonden.');
  await box.fill('SR-02');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Kies rack').locator('option:checked')).toHaveText('SR-02');
  await expect(page).toHaveURL(/view=rack/);

  await page.keyboard.press('?');
  await expect(dialog.getByRole('heading', { name: 'Sneltoetsen' })).toBeVisible();
  await dialog.getByLabel('Sneltoetsen van één teken gebruiken').uncheck();
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+k');
  await expect(box).toBeFocused();
});

test('keeps favourite and recent models at the top', async ({ page }) => {
  await openApp(page);
  const panel = details(page);
  await panel.getByLabel('Zoek op merk of type').fill('UPS 3U');
  await panel.getByRole('button', { name: 'Favoriet: UPS 3U' }).click();
  await panel.getByLabel('Zoek op merk of type').fill('');
  await expect(panel.getByRole('heading', { name: 'Favorieten' })).toBeVisible();
  await expect(panel.locator('.models > li').first()).toContainText('UPS 3U');
  await page.reload();
  await expect(panel.locator('.models > li').first()).toContainText('UPS 3U');
});

test('drags with a finger from the grip on a touch screen', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, hasTouch: true });
  const page = await context.newPage();
  await copyOfDemo(page, 'VL', 'TOUCH');
  await page.goto(
    `${(await drawingOf(page, 'TOUCH')).replace('/customers/', '/c/').replace('/drawings/', '/d/')}?view=rack`,
  );
  const panel = details(page);
  await panel.getByLabel('Zoek op merk of type').fill('Shelf 1U');
  const row = panel.locator('.models > li').first();
  const from = await row.locator('.grip').boundingBox();
  const to = await page.locator('.pane--plan').getByRole('button', { name: 'U32, Voorkant' }).boundingBox();
  if (!from || !to) throw new Error('Nothing to drag');
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const target = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await touch('touchStart', from.x + 8, from.y + from.height / 2);
  await touch('touchMove', target.x + 30, target.y + 30);
  await touch('touchMove', target.x, target.y);
  await touch('touchEnd', target.x, target.y);
  await expect(panel.getByRole('heading', { name: 'SH1' })).toBeVisible();
  await expect(panel).toContainText('U32');
  await context.close();
});
