import { attachJson, expect, test } from '../../lib/fixtures';
import { attachMarked } from '../../lib/highlight';
import { bareCurrencyCodes, FIAT_CODES, parseMoney, thousandsStyle } from '../../lib/money';
import { BALANCE_URL, walletInvariants, type WalletResponse } from '../../lib/wallet';

test('header balance equals the wallet API', async ({ page, site, recorder }) => {
  await page.goto(`/${site.defaultLanguage}`);
  const wallet = await recorder
    .waitFor<WalletResponse>(BALANCE_URL)
    .catch((e) => {
      throw new Error(`No balance response: session expired? Run "npm run login -- ${site.id}". (${e.message})`);
    });
  await attachJson('wallet.json', wallet[site.currency]);

  const cur = wallet[site.currency];
  expect(cur, `wallet has no ${site.currency} entry`).toBeDefined();
  expect.soft(walletInvariants(wallet), 'wallet response is inconsistent').toEqual([]);

  const header = page.locator('a[href$="/my-account"]').filter({ hasText: site.currency }).first();
  await expect(header).toBeVisible();
  const text = (await header.innerText()).trim();
  const shown = parseMoney(text);
  test.info().annotations.push({ type: 'header', description: text });
  expect(shown?.currency).toBe(site.currency);
  expect(shown?.amount, `header shows "${text}", API available = ${cur.available}`).toBeCloseTo(cur.available, 2);
});

test('no amount is missing next to a currency (home page, logged in)', async ({ page, site }) => {
  await page.goto(`/${site.defaultLanguage}`);
  await page.waitForTimeout(6000);
  const bare = await page.evaluate(bareCurrencyCodes, FIAT_CODES);
  await attachJson('bare-currency-codes.json', bare);
  if (bare.length) await attachMarked(page, 'currency', bare.map((b) => b.code));
  expect(bare, 'currency shown without an amount').toEqual([]);
});

test('money amounts use one format across the page', async ({ page, site }) => {
  await page.goto(`/${site.defaultLanguage}/promo`);
  await page.waitForTimeout(5000);
  const amounts = await page.evaluate((codes) => {
    const rx = new RegExp(`\\d[\\d.,\\s\\u00a0\\u202f]*\\s?(${codes.join('|')})\\b`);
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.children.length === 0 && rx.test(e.textContent ?? ''))
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim());
  }, FIAT_CODES);

  const byStyle: Record<string, string[]> = {};
  for (const a of new Set(amounts)) {
    const style = thousandsStyle(a);
    if (style) (byStyle[style] ??= []).push(a);
  }
  await attachJson('amount-formats.json', byStyle);
  const odd = byStyle.none ?? (Object.keys(byStyle).length > 1 ? Object.values(byStyle).flat() : []);
  if (odd.length) await attachMarked(page, 'amounts', odd);
  expect.soft(byStyle.none ?? [], 'amounts of 5+ digits without a thousands separator').toEqual([]);
  expect(
    Object.keys(byStyle).length,
    `thousands separators mixed on the page: ${JSON.stringify(byStyle)}`,
  ).toBeLessThanOrEqual(1);
});
