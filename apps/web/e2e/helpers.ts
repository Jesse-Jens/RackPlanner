import { test as base, expect, type Page } from '@playwright/test';

/** Every test fails on an error in the browser console. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(message.text());
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function openApp(page: Page, url = '/'): Promise<void> {
  await page.goto(url);
  await expect(page.locator('.scene[data-visible="true"]')).toBeVisible({ timeout: 30_000 });
}

/** Id of a port, found through the API so tests can use names. */
export async function portId(page: Page, device: string, modelKey: string): Promise<string> {
  return page.evaluate(
    async ([name, key]) => {
      const [customer] = await (await fetch('/api/customers')).json();
      const url = `/api/customers/${customer.id}/drawings/${customer.drawings[0].id}`;
      const dossier = await (await fetch(url)).json();
      const owner = dossier.devices.find((d: { name: string }) => d.name === name);
      return dossier.ports.find(
        (p: { deviceId: string; modelKey: string }) => p.deviceId === owner.id && p.modelKey === key,
      ).id;
    },
    [device, modelKey] as const,
  );
}

export const details = (page: Page) => page.getByRole('complementary', { name: /Details/ });
