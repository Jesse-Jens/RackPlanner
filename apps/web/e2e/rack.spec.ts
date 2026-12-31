import { details, expect, openApp, portId, test } from './helpers.ts';

test('shows the front and the rear', async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Voorbeeldlogistiek');
  const front = page.getByRole('group', { name: 'SR-01, Voorkant' });
  await expect(front.getByRole('button', { name: 'SW1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Draai kast' }).click();
  const rear = page.getByRole('group', { name: 'SR-01, Achterkant' });
  await expect(rear.getByRole('button', { name: 'UPS1' })).toBeVisible();
});

test('follows a port in the 2D view to the endpoint and to the gateway', async ({ page }) => {
  await openApp(page);
  await page.locator(`[data-port="${await portId(page, 'SW1', 'copper:5')}"]`).click();
  const steps = details(page).locator('.step');
  await expect(steps.filter({ hasText: 'PP1' })).toBeVisible();
  await expect(steps.filter({ hasText: 'WCD-005' })).toBeVisible();
  await expect(steps.filter({ hasText: 'WP-05' })).toContainText('198.51.100.14');
  await expect(details(page).getByRole('heading', { name: 'Verder naar de gateway' })).toBeVisible();
  await expect(steps.last()).toContainText('GW1');
  await page.keyboard.press('Escape');
  await expect(details(page)).toContainText('Klik op een poort');
});

test('selects a port with a click in the 3D view', async ({ page }) => {
  await openApp(page);
  const port = await portId(page, 'GW1', 'lan:7');
  const at = await page.evaluate((id) => window.__locatePort?.(id), port);
  if (!at) throw new Error('Port is not on screen');
  await page.mouse.click(at.x, at.y);
  await expect(details(page).locator('.step').first()).toContainText('GW1');
  await expect(details(page)).toContainText('er zit geen kabel in');
});

test('follows every endpoint to the gateway', async ({ page }) => {
  await openApp(page);
  await page.getByRole('link', { name: 'Endpoints' }).click();
  const names = await page.locator('tbody .row-button').allInnerTexts();
  const network = names.filter((name) => /^(WP|TEL|PRN|AP|CAM)-/.test(name));
  expect(network).toHaveLength(42);
  for (const name of network) {
    await page.getByRole('button', { name, exact: true }).click();
    const steps = details(page).locator('.step');
    await expect(steps.filter({ hasText: name }).first()).toBeVisible();
    await expect(steps.last(), name).toContainText('GW1');
  }
});

test('shows depths from the side', async ({ page }) => {
  await openApp(page);
  await page.getByRole('tab', { name: 'Zijaanzicht' }).click();
  await expect(page.getByText('740 mm').first()).toBeVisible();
  await expect(page.getByText(/UPS1\s+300 mm/)).toBeVisible();
});

test('works in English and remembers the choice', async ({ page }) => {
  await openApp(page);
  await page.locator('.menu summary').click();
  await page.getByLabel('Taal').selectOption('en');
  await expect(page.getByRole('button', { name: 'Turn rack' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Turn rack' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('works without WebGL, except for the 3D view', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      ...rest: unknown[]
    ) {
      if (kind.startsWith('webgl')) return null;
      return Reflect.apply(original, this, [kind, ...rest]);
    } as typeof original;
  });
  await openApp(page, { view: 'cables' });
  await page.getByRole('link', { name: 'Rack', exact: true }).click();
  await expect(page.getByText('Deze browser kan geen 3D tonen.')).toBeVisible();
  await page.locator(`[data-port="${await portId(page, 'SW1', 'copper:1')}"]`).click();
  await expect(details(page).locator('.step').last()).toContainText('GW1');
});

for (const [name, width, height] of [
  ['tablet', 1024, 768],
  ['phone', 390, 844],
] as const) {
  test(`fits on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.locator(`[data-port="${await portId(page, 'SW1', 'copper:5')}"]`).click();
    await expect(details(page).locator('.step').first()).toBeVisible();
    for (const address of ['/', '/users', '/audit']) {
      await page.goto(address);
      await expect(page.getByRole('heading', { level: 2 })).toBeVisible();
      const width = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(width, address).toBe(0);
    }
  });
}
