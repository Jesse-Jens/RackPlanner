import { expect, openApp, test } from './helpers.ts';

const BUILT = 'http://127.0.0.1:3100';

test('the built version works under the strict security policy', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(BUILT) && !request.url().startsWith('blob:')) outside.push(request.url());
  });
  await openApp(page, { origin: BUILT });
  expect(outside).toEqual([]);
  // Tools for development must not be part of it.
  expect(await page.evaluate(() => '__locatePort' in window)).toBe(false);
  await page.goto(`${BUILT}/dev/benchmark`);
  await expect(page.getByRole('button', { name: 'Start de meting' })).toHaveCount(0);
});
