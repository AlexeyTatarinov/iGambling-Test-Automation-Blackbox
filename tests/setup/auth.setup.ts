import fs from 'node:fs';
import path from 'node:path';
import { authFile, envPrefix } from '../../config/sites';
import { test as setup } from '../../lib/fixtures';
import { BALANCE_URL } from '../../lib/wallet';

const MAX_AGE_HOURS = 12;

setup('log in to the test account', async ({ page, site, recorder }) => {
  const file = authFile(site);
  if (fs.existsSync(file)) {
    const ageHours = (Date.now() - fs.statSync(file).mtimeMs) / 3_600_000;
    setup.skip(ageHours < MAX_AGE_HOURS, `saved session is ${ageHours.toFixed(1)} h old`);
  }

  const prefix = envPrefix(site);
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  setup.skip(!email || !password, `no ${prefix}_EMAIL / ${prefix}_PASSWORD in .env: using the saved session if there is one`);

  await page.goto(`/${site.defaultLanguage}/login`);
  // The form opens on phone login; switch to e-mail.
  await page.getByText(/correo electr[oó]nico|e-?mail/i).first().click();
  await page.locator('form input:not([type=password]):visible').first().fill(email!);
  await page.locator('form input[type=password]').fill(password!);
  await page.locator('form button[type=submit]').click();
  await recorder.waitFor(BALANCE_URL, { timeout: 30_000 });

  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.context().storageState({ path: file });
});
