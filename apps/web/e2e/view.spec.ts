import type { Browser, Page } from '@playwright/test';
import type { CustomerSummary } from '@rackplanner/schema';
import { copyOfDemo, details, expect, notice, openApp, syncStatus, test } from './helpers.ts';

/** The built application at the entrance for customers. */
const CUSTOMER = 'http://127.0.0.1:3101';
const headers = { 'sec-fetch-site': 'same-origin' };

const customerOf = async (page: Page, code: string) => {
  const list = (await (await page.request.get('/api/customers')).json()) as CustomerSummary[];
  const found = list.find((c) => c.shortCode === code);
  if (!found) throw new Error(`No customer ${code}`);
  return found;
};

/** A browser of its own in which a customer is signed in. Errors in its console count as well. */
async function signedIn(browser: Browser, problems: string[], email: string, size?: object): Promise<Page> {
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

async function renamePanel(page: Page, code: string, name: string): Promise<void> {
  await openApp(page, { code });
  await device(page, 'PP1').click();
  await details(page).getByRole('button', { name: 'Bewerk', exact: true }).click();
  await details(page).getByRole('textbox', { name: 'Naam', exact: true }).fill(name);
  await details(page).getByRole('button', { name: 'Opslaan' }).click();
  await expect(syncStatus(page)).toHaveText('Opgeslagen');
}

/** A copy of the bakery with an account for its customer. */
async function dossierWithAccount(page: Page, code: string): Promise<{ id: string; email: string }> {
  await copyOfDemo(page, 'VBB', code);
  const { id } = await customerOf(page, code);
  const email = `${code.toLowerCase()}@klant.example`;
  const data = { name: `Klant ${code}`, email, role: 'customer', customerIds: [id] };
  expect((await page.request.post('/api/users', { headers, data })).status()).toBe(200);
  return { id, email };
}

const sections = (page: Page) => page.getByRole('navigation', { name: 'Onderdelen' });
const device = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openRack(page: Page): Promise<void> {
  await sections(page).getByRole('link', { name: 'Rack', exact: true }).click();
  await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });
}

test('a change of staff reaches the customer within five seconds', async ({ page, browser, problems }) => {
  const { email } = await dossierWithAccount(page, 'KV1');
  const customer = await signedIn(browser, problems, email);
  await openRack(customer);
  await customer.getByRole('button', { name: 'Draai kast' }).click();
  await expect(customer.locator('.side-name')).toHaveText('Achterkant');
  await customer.getByRole('button', { name: 'Draai kast' }).click();
  await device(customer, 'SW1').click();
  await expect(details(customer).getByRole('heading', { name: 'SW1' })).toBeVisible();
  // A page or a drawing that was loaded again would have a new canvas.
  const canvas = customer.locator('.scene canvas');
  await canvas.evaluate((element) => element.setAttribute('data-same', 'yes'));

  await renamePanel(page, 'KV1', 'PP-NIEUW');
  await expect(device(customer, 'PP-NIEUW')).toBeVisible({ timeout: 5000 });
  await expect(details(customer).getByRole('heading', { name: 'SW1' })).toBeVisible();
  await expect(canvas).toHaveAttribute('data-same', 'yes');
});

test('a customer follows a path and has nothing to edit with', async ({ browser, problems }) => {
  const page = await signedIn(browser, problems, 'lou@logistiek.example');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Voorbeeldlogistiek');
  await expect(page.getByText(/^Bijgewerkt op .*\d{4}.*\d:\d\d$/)).toBeVisible();
  await expect(sections(page).getByRole('link')).toHaveText([
    'Overzicht',
    'Rack',
    'Verbindingen',
    'Endpoints',
    'VLANs',
  ]);
  const editing =
    /^(Bewerk|Verwijder|Dupliceer|Verplaats|Kabel aansluiten|Poorten instellen|Bulk patchen|Ongedaan maken|Opnieuw|.*uitval.*|.* toevoegen)$/i;
  const none = async () => {
    await expect(page.getByRole('button', { name: editing })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Bevindingen|Nog uit te zoeken|Controles/ })).toHaveCount(0);
  };
  await none();

  await sections(page).getByRole('link', { name: 'Endpoints' }).click();
  await expect(page.getByRole('columnheader')).toHaveText(['Naam', 'Soort', 'Ruimte']);
  await page.getByRole('button', { name: 'AP-04', exact: true }).click();
  await expect(details(page).locator('.steps').first()).toContainText('SW2');
  await none();

  await openRack(page);
  await device(page, 'SW1').click();
  await expect(details(page).getByRole('heading', { name: 'SW1' })).toBeVisible();
  await none();
  await expect(page.getByRole('button', { name: /is vrij/ })).toHaveCount(0);
  await sections(page).getByRole('link', { name: 'Verbindingen' }).click();
  await page.getByRole('button', { name: 'P-032', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: /P-032/ })).toBeVisible();
  await none();

  // The addresses of staff do not exist here.
  expect((await page.request.get(`${CUSTOMER}/api/customers`)).status()).toBe(404);
  await page.goto(`${CUSTOMER}/library`);
  await expect(page.getByText('Deze pagina bestaat niet')).toBeVisible();
});

test('hiding something and pausing work at once', async ({ page, browser, problems }) => {
  const { id, email } = await dossierWithAccount(page, 'KV2');
  const customer = await signedIn(browser, problems, email);
  await page.goto(`/c/${id}`);
  const view = page.getByRole('region', { name: 'Klantweergave' });
  await view.getByRole('checkbox', { name: 'Endpoints' }).uncheck();
  await view.getByRole('checkbox', { name: 'IP-adressen' }).check();
  await view.getByRole('button', { name: 'Opslaan' }).click();
  await expect(notice(page)).toContainText('Opgeslagen');
  await expect(sections(customer).getByRole('link', { name: 'Endpoints' })).toHaveCount(0, { timeout: 5000 });

  await view.getByRole('button', { name: 'Klantweergave pauzeren' }).click();
  await expect(view.getByText(/^Gepauzeerd op/)).toBeVisible();
  await renamePanel(page, 'KV2', 'PP-LATER');
  await expect(page.getByRole('link', { name: 'Klantweergave gepauzeerd' })).toBeVisible();

  // The preview shows the same as the customer: still the released version.
  await page.getByRole('link', { name: 'Bekijk als klant' }).click();
  await expect(page.getByText('Dit ziet de klant')).toBeVisible();
  await openRack(page);
  await openRack(customer);
  for (const viewer of [page, customer]) {
    await expect(device(viewer, 'PP1')).toBeVisible();
    await expect(device(viewer, 'PP-LATER')).toHaveCount(0);
  }
  const saved = await page.request.put(`/api/customers/${id}/pause`, { headers, data: { paused: false } });
  expect(saved.status()).toBe(200);
  for (const viewer of [page, customer]) {
    await expect(device(viewer, 'PP-LATER')).toBeVisible({ timeout: 5000 });
  }
  await page.getByRole('link', { name: 'Terug naar beheer' }).click();
  await expect(page.getByRole('button', { name: 'Ongedaan maken' })).toBeVisible();
});

test('a design is only visible while it is shared', async ({ page, browser, problems }) => {
  const { id, email } = await dossierWithAccount(page, 'KV3');
  const customer = await signedIn(browser, problems, email);
  const data = { name: 'Nieuwe kast' };
  const made = await page.request.post(`/api/customers/${id}/drawings`, { headers, data });
  expect(made.status()).toBe(200);
  const choice = customer.getByRole('combobox', { name: 'Kies tekening' });
  await expect(choice).toHaveCount(0);

  await page.goto(`/c/${id}`);
  await page.getByRole('button', { name: 'Nieuwe kast delen met klant' }).click();
  await choice.selectOption({ label: 'Ontwerp: Nieuwe kast' }, { timeout: 5000 });
  await expect(customer).toHaveTitle(/Ontwerp: Nieuwe kast/);
  await expect(choice.locator('option:checked')).toHaveText('Ontwerp: Nieuwe kast');

  await page.getByRole('button', { name: 'Nieuwe kast niet meer delen met klant' }).click();
  await expect(customer.getByText('Dit ontwerp is niet meer beschikbaar.')).toBeVisible({ timeout: 5000 });
  await customer.getByRole('link', { name: 'Naar het huidige netwerk' }).click();
  await expect(sections(customer)).toBeVisible();
  await expect(choice).toHaveCount(0);
});

test('an account that is taken away loses the open page', async ({ page, browser, problems }) => {
  const { email } = await dossierWithAccount(page, 'KV4');
  const customer = await signedIn(browser, problems, email);
  const users = (await (await page.request.get('/api/users')).json()) as { id: string; email: string }[];
  const user = users.find((u) => u.email === email);
  await page.request.patch(`/api/users/${user?.id}`, { headers, data: { disabled: true } });
  await expect(customer.getByRole('heading', { name: 'Demo-accounts' })).toBeVisible({ timeout: 10_000 });
  await expect(customer.locator('body')).not.toContainText('Test KV4');
  // The answers with 401 are what this test is about.
  for (const problem of problems.splice(0)) expect(problem).toContain('401');
});

test('presents on a projector and closes again', async ({ browser, problems }) => {
  const page = await signedIn(browser, problems, 'lou@logistiek.example');
  await openRack(page);
  const size = () => page.evaluate(() => getComputedStyle(document.body).fontSize);
  const before = await size();
  await page.getByRole('button', { name: 'Presenteren' }).click();
  await expect(page.locator('.topbar')).toHaveCount(0);
  await expect(page.getByText('Voorbeeldlogistiek', { exact: true })).toBeVisible();
  expect(Number.parseFloat(await size())).toBeGreaterThan(Number.parseFloat(before));
  await page.getByRole('button', { name: 'Presentatie sluiten' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
});

for (const [name, size] of [
  ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ['tablet', { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`works by touch on a ${name}`, async ({ browser, problems }) => {
    const page = await signedIn(browser, problems, 'bo@bakkerij.example', size);
    await openRack(page);
    // Nothing sticks out at the side.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      size.viewport.width,
    );
    await sections(page).getByRole('link', { name: 'Endpoints' }).tap();
    await page.locator('tbody').getByRole('button').first().tap();
    await expect(details(page).locator('.steps').first()).toBeVisible();
    await page.locator('.menu summary').tap();
    await page.getByLabel('Taal').selectOption('en');
    await expect(page.getByRole('link', { name: 'Overview' })).toBeVisible();
  });
}
