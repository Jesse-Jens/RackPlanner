import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { Dossier } from '@rackplanner/schema';
import {
  CUSTOMER,
  copyOfDemo,
  customerOf,
  details,
  dossierOf,
  dossierWithAccount,
  drawingOf,
  expect,
  headers,
  notice,
  openApp,
  signedIn,
  syncStatus,
  test,
} from './helpers.ts';

/** Presses a button that gives a file, and reads that file. */
async function saved(page: Page, press: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [file] = await Promise.all([page.waitForEvent('download'), press()]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
const rackOf = (dossier: Dossier, name: string) => dossier.racks.find((r) => r.name === name)?.id ?? '';
const status = async (page: Page, code: string, label: string) =>
  (await dossierOf(page, code)).cables.find((c) => c.label === label)?.status;

test('the patch instruction is worked through step by step, with every cable in 3D', async ({ page }) => {
  await copyOfDemo(page, 'VBB', 'PATCH');
  const drawing = await drawingOf(page, 'PATCH');
  const { cables, racks } = await dossierOf(page, 'PATCH');
  const some = cables.filter((c) => c.label).slice(0, 2);
  const changes = some.map((c) => ({
    ...{ op: 'update', type: 'cables', key: c.id },
    ...{ was: { status: c.status }, set: { status: 'planned' } },
  }));
  const revisions = Object.fromEntries(racks.map((r) => [r.id, r.revision]));
  const data = { id: crypto.randomUUID(), changes, revisions };
  const answer = await page.request.post(`/api${drawing}/commands`, { headers, data });
  expect(answer.status(), await answer.text()).toBe(200);

  await openApp(page, { code: 'PATCH', view: 'export' });
  await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });
  const list = page.getByRole('region', { name: 'Patchinstructie' });
  const total = cables.length;
  await expect(list.getByText(`${total - 2} van ${total} kabels zijn aangesloten.`)).toBeVisible();
  await expect(list.getByRole('checkbox')).toHaveCount(2);

  // Choosing a step shows that cable, with a name at both ends.
  const label = some[0]?.label ?? '';
  const step = page.getByRole('button', { name: new RegExp(`^${label} `) });
  await step.click();
  await expect(step).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.scene-label--end span:visible')).toHaveCount(2);
  await page.getByRole('group', { name: 'Kabel' }).getByRole('button', { name: 'Naar' }).click();

  // A ticked step stays where it is until the person asks for the list again.
  const box = list.getByRole('listitem').filter({ has: step }).getByRole('checkbox');
  await box.check();
  await expect(list.getByText(`${total - 1} van ${total} kabels zijn aangesloten.`)).toBeVisible();
  await expect(box).toBeVisible();
  await expect(syncStatus(page)).toHaveText('Opgeslagen');
  expect(await status(page, 'PATCH', label)).toBe('connected');
  await page.getByRole('button', { name: 'Nog te doen (1)' }).click();
  await expect(list.getByRole('checkbox')).toHaveCount(1);
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(list.getByRole('checkbox')).toHaveCount(2);

  await page.getByRole('button', { name: 'Pad bekijken' }).click();
  await expect(details(page).getByRole('heading', { name: new RegExp(label) })).toBeVisible();
});

test('documents and lists are saved as files', async ({ page }) => {
  await openApp(page, { view: 'export' });
  await page.getByRole('link', { name: 'Bestanden' }).click();
  const get = (name: string) =>
    saved(page, () => page.getByRole('button', { name: `Download ${name}`, exact: true }).click());
  for (const [name, file] of [
    ['Netwerkdocumentatie (PDF)', 'VL-documentation.pdf'],
    ['Patchinstructie (PDF)', 'VL-patch.pdf'],
    ['Bevindingenrapport (PDF)', 'VL-findings.pdf'],
  ] as const) {
    const pdf = await get(name);
    expect(pdf.name).toBe(file);
    expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  }
  await page.getByLabel('Taal van de bestanden').selectOption('en');
  const csv = await get('Apparaten (CSV)');
  expect(csv.name).toBe('VL-devices.csv');
  expect(csv.bytes.toString()).toContain('SR-01');
  expect(csv.bytes.toString()).toMatch(/^\uFEFFRack,/);
});

test('labels are shown first and then made', async ({ page }) => {
  await copyOfDemo(page, 'VBB', 'LABEL');
  await openApp(page, { code: 'LABEL', view: 'export' });
  await page.getByRole('link', { name: 'Labels', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Voorbeeld van het eerste vel' });
  await page.getByLabel('Labels voor').selectOption('ports');
  await expect(preview.getByText('0A.WK01-11:01')).toBeVisible();

  await page.getByLabel('Schrijfwijze').selectOption('pattern');
  await page.getByRole('textbox', { name: 'Patroon' }).fill('{rack}/{poort}');
  await expect(page.getByText('Deze velden bestaan niet: {poort}')).toBeVisible();
  await page.getByRole('textbox', { name: 'Patroon' }).fill('{rack}/{device}/{nn}');
  await expect(preview.getByText('WK-01/PP1/01')).toBeVisible();
  await page.getByLabel('Vel', { exact: true }).selectOption('L7651');
  await page.getByLabel(/^Beginnen bij label/).fill('4');
  await expect(preview.locator('.sheet-gone')).toHaveCount(3);
  const pdf = await saved(page, () => page.getByRole('button', { name: 'Maak pdf met labels' }).click());
  expect(pdf.name).toBe('LABEL-labels.pdf');
  expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');

  // The sheet and the pattern are still there the next time.
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Patroon' })).toHaveValue('{rack}/{device}/{nn}');
  await expect(page.getByLabel('Vel', { exact: true })).toHaveValue('L7651');
  await page.getByText('Maten van het vel (A4)').click();
  await page.getByLabel('Kolommen').fill('9');
  await expect(page.getByRole('alert')).toHaveText('Dit past niet op A4.');
  await expect(page.getByRole('button', { name: 'Maak pdf met labels' })).toBeDisabled();
});

test('a check with photos, and what the customer gets of it', async ({ page, browser, problems }) => {
  const { id, email } = await dossierWithAccount(page, 'CHECK');
  const rackId = rackOf(await dossierOf(page, 'CHECK'), 'WK-01');
  const row = page.getByRole('row', { name: /Test CHECK/ });
  await page.goto('/');
  await expect(row).toContainText('1 rack');

  // The code on the rack leads to it.
  await page.goto(`/r/${rackId}`);
  await expect(page).toHaveURL(new RegExp(`/c/${id}/d/.*rack=${rackId}`));
  const panel = details(page);
  await expect(panel.getByText('Nog nooit gecontroleerd')).toBeVisible();
  await panel.getByRole('button', { name: 'Nu gecontroleerd' }).click();
  await expect(notice(page)).toContainText('WK-01 is gecontroleerd');
  await expect(panel.getByText(/door Testgebruiker/)).toContainText('In orde');
  const picture = {
    name: 'foto.jpg',
    mimeType: 'image/jpeg',
    buffer: await page.screenshot({ type: 'jpeg' }),
  };
  await panel.getByLabel('Foto voorkant toevoegen').setInputFiles(picture);
  await expect(panel.getByRole('img', { name: /^Voorkant van WK-01/ })).toBeVisible();
  await panel.getByLabel('Foto achterkant toevoegen').setInputFiles(picture);
  await expect(panel.getByRole('img', { name: /^Achterkant van WK-01/ })).toBeVisible();
  const text = { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('geen foto') };
  await panel.getByLabel('Foto achterkant toevoegen').setInputFiles(text);
  await expect(panel.getByRole('alert')).toHaveText('Dit is geen JPEG-, PNG- of WebP-foto.');
  expect(problems.splice(0).every((line) => line.includes('422'))).toBe(true);
  await panel.getByRole('button', { name: /^Voorkant van WK-01/ }).click();
  const dialog = page.getByRole('dialog', { name: /^Voorkant van WK-01/ });
  await expect(dialog.getByText('Toegevoegd door Testgebruiker')).toBeVisible();
  await dialog.getByLabel('Zichtbaar voor de klant').click();
  await expect(dialog.getByLabel('Zichtbaar voor de klant')).toBeChecked();
  await dialog.getByRole('button', { name: 'Sluiten' }).click();
  await page.goto('/');
  await expect(row).not.toContainText('1 rack');

  // The customer sees neither photos nor a PDF until both are switched on.
  const customer = await signedIn(browser, problems, email);
  await customer.goto(`${CUSTOMER}/r/${rackId}`);
  await expect(customer).toHaveURL(`${CUSTOMER}/c/${id}?view=rack&rack=${rackId}`);
  await expect(details(customer).getByRole('heading', { name: 'WK-01' })).toBeVisible();
  const pdfButton = customer.getByRole('button', { name: 'Download pdf' });
  await expect(pdfButton).toHaveCount(0);
  await expect(details(customer).getByRole('heading', { name: "Foto's" })).toHaveCount(0);
  await page.goto(`/c/${id}`);
  await page.getByLabel("Foto's die je per foto vrijgeeft").check();
  await page.getByLabel('Documentatie als pdf').check();
  await page.locator('.choices').getByRole('button', { name: 'Opslaan' }).click();
  await expect(details(customer).getByRole('img')).toHaveCount(1);
  await expect(details(customer).getByRole('img')).toHaveAttribute('alt', /^Voorkant van WK-01/);
  await details(customer)
    .getByRole('button', { name: /^Voorkant/ })
    .click();
  await expect(customer.getByRole('dialog').getByRole('img')).toBeVisible();
  await expect(customer.getByRole('dialog')).not.toContainText('Testgebruiker');
  await customer.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();
  await expect(details(customer)).not.toContainText('Controle op locatie');
  const pdf = await saved(customer, () => pdfButton.click());
  expect(pdf.name).toBe('documentation.pdf');

  // A rack of somebody else gives nothing away.
  const other = rackOf(await dossierOf(page, 'VL'), 'SR-01');
  await customer.goto(`${CUSTOMER}/r/${other}`);
  await expect(customer.getByText('Dit rack is niet gevonden')).toBeVisible();
  expect(problems.splice(0).every((line) => line.includes('404'))).toBe(true);
});

test('a customer file goes out as a ZIP and comes in again as a new customer', async ({ page, problems }) => {
  await copyOfDemo(page, 'VBB', 'ZIP');
  const { id } = await customerOf(page, 'ZIP');
  await page.goto(`/c/${id}`);
  const zip = await saved(page, () => page.getByRole('button', { name: 'Download dossier (ZIP)' }).click());
  expect(zip.name).toMatch(/^ZIP-\d{4}-\d\d-\d\d\.zip$/);

  await page.goto('/');
  await page.getByRole('button', { name: 'Dossier importeren' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dossier importeren' });
  const choose = (buffer: Buffer) =>
    // The name that Windows gives to the type of these files.
    dialog
      .getByLabel('ZIP-bestand')
      .setInputFiles({ name: 'dossier.zip', mimeType: 'application/x-zip-compressed', buffer });
  await choose(Buffer.from('geen zip'));
  await dialog.getByRole('button', { name: 'Importeren' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Dit is geen dossier van deze app.');
  expect(problems.splice(0).every((line) => line.includes('422'))).toBe(true);
  await choose(zip.bytes);
  await dialog.getByRole('button', { name: 'Importeren' }).click();
  await expect(notice(page)).toContainText('Test ZIP is geïmporteerd');
  await expect(page.getByLabel(/^Korte code/)).toHaveValue('ZIP-2');
  const [before, after] = [await dossierOf(page, 'ZIP'), await dossierOf(page, 'ZIP-2')];
  expect(after.devices.map((d) => d.name)).toEqual(before.devices.map((d) => d.name));
  expect(after.cables).toHaveLength(before.cables.length);
  expect(after.customer.id).not.toBe(before.customer.id);
});

test('on a phone the cable stays in view next to the steps', async ({ browser, problems }) => {
  const context = await browser.newContext({
    ...{ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    baseURL: 'http://127.0.0.1:3100',
  });
  const page = await context.newPage();
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await openApp(page, { view: 'export' });
  await page.getByRole('button', { name: /^Alle stappen/ }).click();
  const step = page.getByRole('region', { name: 'Patchinstructie' }).locator('.change').nth(12);
  await step.scrollIntoViewIfNeeded();
  await step.click();
  await expect(step).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: '3D' })).toBeInViewport({ ratio: 0.9 });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(390);
});
