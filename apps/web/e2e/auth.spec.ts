import { type ChildProcess, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { generate } from 'otplib';
import { expect, test } from './helpers.ts';

/** A server of its own with local accounts and an empty database. */
const PORT = 3110;
const DATA_DIR = `${import.meta.dirname}/../.e2e-data-local`;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;
let setupUrl = '';

test.beforeAll(async () => {
  rmSync(DATA_DIR, { recursive: true, force: true });
  const env = {
    PATH: process.env.PATH,
    AUTH_MODE: 'local',
    PORT: String(PORT),
    CUSTOMER_PORT: String(PORT + 1),
    DATA_DIR,
  };
  server = spawn(process.execPath, ['../server/src/main.ts'], { cwd: `${import.meta.dirname}/..`, env });
  setupUrl = await new Promise<string>((resolve, reject) => {
    let output = '';
    server.stdout?.on('data', (chunk) => {
      output += chunk;
      const url = /http:\S+\/setup#\S+/.exec(output)?.[0];
      if (url) resolve(url);
    });
    server.once('exit', () => reject(new Error(output)));
  });
});
test.afterAll(() => {
  server.kill();
});

/** A device with a fingerprint reader, simulated by the browser. */
async function withAuthenticator(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

test('sets up the first administrator with a passkey, invites someone and signs in with a password', async ({
  page,
  browser,
}) => {
  await withAuthenticator(page);
  await page.goto(BASE);
  await expect(page.getByText('Er is nog geen beheerder.')).toBeVisible();

  await page.goto(setupUrl);
  await page.getByLabel('Naam').fill('Eerste Beheerder');
  await page.getByLabel('E-mailadres').fill('beheer@example.com');
  await page.getByRole('button', { name: 'Passkey aanmaken' }).click();
  const menu = page.getByRole('navigation');
  await expect(menu.getByRole('link', { name: 'Gebruikers' })).toBeVisible();

  await page.locator('.menu summary').click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await page.getByRole('button', { name: 'Inloggen met passkey' }).click();
  await menu.getByRole('link', { name: 'Gebruikers' }).click();

  await page.getByRole('button', { name: 'Gebruiker toevoegen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Naam').fill('Tweede Technicus');
  await dialog.getByLabel('E-mailadres').fill('technicus@example.com');
  await dialog.getByRole('button', { name: 'Opslaan' }).click();
  const row = page.getByRole('row', { name: /Tweede Technicus/ });
  await expect(row).toContainText('Nog niet ingesteld');
  await row.getByRole('button', { name: 'Maak uitnodiging' }).click();
  const invite = await dialog.getByRole('textbox').inputValue();
  await dialog.getByRole('button', { name: 'Sluiten' }).click();

  // The invited person, in a browser of their own, chooses a password and a code.
  const other = await (await browser.newContext()).newPage();
  await other.goto(invite);
  await expect(other.getByText('Tweede Technicus')).toBeVisible();
  await other.getByText('Liever een wachtwoord met code').click();
  await expect(other.getByAltText(/QR-code/)).toBeVisible();
  const secret = (await other.getByText(/^[A-Z2-7]{32}$/).textContent()) ?? '';
  await other.getByLabel('Nieuw wachtwoord').fill('een lang wachtwoord');
  // The code of the previous half minute, so the current one is still unused for signing in.
  const epoch = Math.floor(Date.now() / 1000) - 30;
  await other.getByLabel(/Code van 6 cijfers/).fill(await generate({ secret, epoch }));
  await other.getByRole('button', { name: 'Account opslaan' }).click();
  await expect(other.locator('.menu summary')).toHaveText('Tweede Technicus');
  await expect(other.getByRole('link', { name: 'Gebruikers' })).toHaveCount(0);

  await other.locator('.menu summary').click();
  await other.getByRole('button', { name: 'Uitloggen' }).click();
  await other.getByLabel('E-mailadres').fill('technicus@example.com');
  await other.getByLabel('Wachtwoord').fill('een lang wachtwoord');
  await other.getByLabel(/Code van 6 cijfers/).fill(await generate({ secret }));
  await other.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await expect(other.locator('.menu summary')).toHaveText('Tweede Technicus');

  // Blocking the account ends the session that is open.
  await row.getByRole('button', { name: 'Bewerk' }).click();
  await dialog.getByLabel('Toegang blokkeren').check();
  await dialog.getByRole('button', { name: 'Opslaan' }).click();
  await expect(row).toContainText('Geblokkeerd');
  await other.reload();
  await expect(other.getByRole('button', { name: 'Inloggen met passkey' })).toBeVisible();

  await menu.getByRole('link', { name: 'Auditlog' }).click();
  await expect(page.getByRole('row', { name: /Tweede Technicus.*ingelogd/ }).first()).toBeVisible();
  await expect(page.getByRole('row', { name: /geblokkeerd: nee → ja/ })).toBeVisible();
});
