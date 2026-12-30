import { expect, test } from './helpers.ts';

/** Only checks that the measurement works. Speed on a build server says nothing about a real laptop. */
test('the benchmark runs to the end', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/dev/benchmark?quick');
  await page.getByRole('button', { name: 'Start de meting' }).click();
  const output = page.getByTestId('benchmark-result');
  await expect(output).toBeVisible({ timeout: 220_000 });
  const result = JSON.parse(await output.innerText());
  expect(result.scene).toMatchObject({ racks: 3, devices: 120, cables: 1500 });
  expect(result.passes).toHaveLength(2);
  expect(result.selection.count).toBeGreaterThan(20);
  expect(result.memory.after.geometries).toBe(result.memory.before.geometries);
  expect(result.memory.after.textures).toBe(result.memory.before.textures);
});
