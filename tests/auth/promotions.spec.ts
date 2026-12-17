import { attachJson, expect, test } from '../../lib/fixtures';
import { PROMO_URL, validatePromotions, type PromoItem } from '../../lib/promotions';

test('offers match the account currency and are well-formed', async ({ page, site, recorder }) => {
  await page.goto(`/${site.defaultLanguage}/promo`);
  const { items } = await recorder.waitFor<{ items: PromoItem[] }>(PROMO_URL);
  await attachJson('offers.json', items);

  const issues = validatePromotions(items, { accountCurrency: site.currency });
  await attachJson('offer-issues.json', issues);
  for (const w of issues.filter((i) => i.severity === 'warning')) {
    test.info().annotations.push({ type: 'warning', description: `${w.id} "${w.title}": ${w.problem}` });
  }
  expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
});

test('"available" counter equals the number of available offers', async ({ page, site, recorder }) => {
  await page.goto(`/${site.defaultLanguage}/promo`);
  const { items } = await recorder.waitFor<{ items: PromoItem[] }>(PROMO_URL);
  const expected = items.filter((i) => i.status === 'available').length;
  const counter = page.getByText(/(disponible|dispon[ií]vel|available)\s*•\s*\d+/i).first();
  await expect(counter).toBeVisible();
  const shown = Number((await counter.innerText()).match(/(\d+)\s*$/)?.[1]);
  expect(shown, `counter says ${shown}, API has ${expected} available offers`).toBe(expected);
});
