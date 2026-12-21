/**
 * Manual login: opens a real browser window on the site's login page, you log
 * in yourself, and the session is saved to .auth/<site>.json for the auth tests.
 *
 *   npm run login -- demo-casino-co
 *   npm run login -- demo-casino-co --account=co-1   (an account of the bonus pool: .auth/co-1.json)
 *
 * On a VPS without a screen, run this on your own machine and copy the file
 * from .auth/ to the server.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { authFile, getSite, proxyFor, selectedSites } from '../config/sites';
import { BALANCE_URL } from '../lib/wallet';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const siteId = args.find((a) => !a.startsWith('--'));
  const account = args.find((a) => a.startsWith('--account='))?.slice('--account='.length);
  if (account !== undefined && !/^[\w-]{2,40}$/.test(account)) throw new Error('Account id: 2–40 letters, digits, - or _');
  const site = siteId ? getSite(siteId) : selectedSites()[0];
  const browser = await chromium.launch({ headless: false, proxy: proxyFor(site) });
  const context = await browser.newContext({ locale: site.locale, timezoneId: site.timezoneId, viewport: site.viewport });
  const page = await context.newPage();
  await page.goto(`${site.baseUrl}/${site.defaultLanguage}/login`);
  console.log(`Log in to ${site.baseUrl} in the browser window (10 minutes)...`);

  await page.waitForResponse((r) => BALANCE_URL.test(r.url()) && r.status() === 200, { timeout: 10 * 60_000 });
  const file = authFile(account ? { ...site, id: account } : site);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await context.storageState({ path: file });
  console.log(`Session saved to ${file}`);
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
