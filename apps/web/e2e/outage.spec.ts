import { copyOfDemo, details, expect, openApp, test } from './helpers.ts';

test('adds up the power per UPS and warns from the chosen limit', async ({ page }) => {
  await openApp(page, { view: 'checks&tab=power' });
  const ups = page.getByRole('row', { name: /^UPS1 / });
  await expect(ups).toContainText('976 W, 98% (hoog)');
  await expect(ups).toContainText('312 W, 31%');
  const server = page.getByRole('row', { name: /^SRV1 / });
  await expect(server).toContainText('PSU 1: UPS2 → Groep 8');
  await expect(server).toContainText('PSU 2: UPS2 → Groep 8');

  // The limit holds for everybody, so it is put back afterwards.
  await page.getByRole('link', { name: 'Wijzig de grens' }).click();
  const limit = page.getByRole('spinbutton', { name: /Waarschuw voor stroom vanaf/ });
  await expect(limit).toHaveValue('80');
  await limit.fill('99');
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByText('Opgeslagen.')).toBeVisible();
  await page.goBack();
  await expect(ups).toContainText('976 W, 98%');
  await expect(ups).not.toContainText('hoog');
  await page.goForward();
  await limit.fill('80');
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(limit).toHaveValue('80');
});

test('shows what goes down with a device, a cable or a group', async ({ page }) => {
  await openApp(page, { view: 'checks&tab=outage' });
  await expect(page.getByText(/failover op protocolniveau\) wordt niet gesimuleerd/)).toBeVisible();
  const checks = page.locator('.checks-page');
  await checks.getByRole('combobox', { name: 'Apparaat', exact: true }).selectOption({ label: 'UPS2' });
  const result = page.getByRole('region', { name: 'Uitval van UPS2' });
  await expect(result.getByRole('status')).toHaveText('Dit raakt 4 apparaten en 7 endpoints.');
  await expect(result.getByRole('button', { name: 'SRV1' })).toBeVisible();

  // The same from the list of weak points, where the group in the wall is the worst.
  const worst = page.getByRole('button', { name: 'Groep 7', exact: true });
  await worst.click();
  await expect(page.getByRole('region', { name: 'Uitval van Groep 7' })).toContainText('9 apparaten en 53');

  // And from the panel of a cable to one workplace, which only concerns that workplace.
  await page.goto(`${page.url().split('?')[0]}?view=cables`);
  await page.getByRole('button', { name: 'P-101', exact: true }).click();
  await details(page).getByRole('button', { name: 'Wat valt er uit?' }).click();
  await expect(page.getByRole('region', { name: /Uitval van P-101/ })).toContainText('1 endpoint');
});

test('shows an outage in the rack and in the table of cables', async ({ page }) => {
  await openApp(page, { view: 'checks&tab=outage' });
  await page
    .locator('.checks-page')
    .getByRole('combobox', { name: 'Apparaat', exact: true })
    .selectOption({ label: 'PDU1' });
  await page.getByRole('button', { name: 'Toon in 3D' }).click();
  await expect(page.locator('.filter-line')).toContainText('Uitval van PDU1');
  // It hangs in the warehouse, so that rack is opened.
  await expect(page.getByLabel('Kies rack').locator('option:checked')).toHaveText('MG-01');
  await page.getByRole('navigation').getByRole('link', { name: 'Verbindingen' }).click();
  await expect(page.locator('.filter-line')).toContainText('Uitval van PDU1');
  await expect(page.getByRole('button', { name: 'P-101', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'P-001', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Wis filter' }).click();
  await expect(page.getByRole('button', { name: 'P-001', exact: true })).toBeVisible();
});

test('records measured power, which then counts for the check', async ({ page }) => {
  await copyOfDemo(page, 'VL', 'ST');
  await openApp(page, { view: 'checks&tab=power', code: 'ST' });
  await page.getByRole('row', { name: /^UPS1 / }).click();
  await details(page).getByRole('button', { name: 'Bewerk' }).click();
  await details(page)
    .getByRole('spinbutton', { name: /Gemeten vermogen/ })
    .fill('1040');
  await details(page).getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByRole('row', { name: /^UPS1 / })).toContainText('1040 W, 104% (te veel)');
  await page.getByRole('link', { name: 'Bevindingen' }).click();
  await expect(page.locator('.finding--error', { hasText: 'UPS1: 1040 W, 104%' })).toBeVisible();
});
