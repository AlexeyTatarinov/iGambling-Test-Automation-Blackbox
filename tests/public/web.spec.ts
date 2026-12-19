import tls from 'node:tls';
import { ALL_LANGS } from '../../config/sites';
import { attachJson, attachShot, expect, test } from '../../lib/fixtures';
import { attachMarked, skipMedia } from '../../lib/highlight';
import { gotoSettled } from '../../lib/i18n-checks';
import { bareCurrencyCodes, FIAT_CODES } from '../../lib/money';
import { endedOnHome, hreflangProblems, langOfUrl } from '../../lib/page-checks';

for (const lang of ALL_LANGS) {
  test(`home page /${lang} loads without errors`, async ({ page, site, problems }) => {
    test.skip(!site.languages.includes(lang), `${site.id} has no ${lang}`);
    const res = await page.goto(`/${lang}`);
    expect(res?.status(), 'HTTP status of the home page').toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}`), { timeout: 30_000 });
    await page.waitForTimeout(5000); // let lazy widgets load and fail
    await attachShot('home', await page.screenshot());

    expect.soft(problems.of('page-error'), 'uncaught JS exceptions').toEqual([]);
    expect.soft(problems.of('http-error', 'request-failed'), 'failed requests to the site').toEqual([]);
    expect.soft(problems.of('console-error'), 'console errors').toEqual([]);
  });

  test(`key pages /${lang}/* answer 200`, async ({ request, site }) => {
    test.skip(!site.languages.includes(lang), `${site.id} has no ${lang}`);
    const bad: string[] = [];
    for (const route of site.routes) {
      const res = await request.get(`/${lang}${route}`, { maxRedirects: 5, timeout: 60_000 });
      if (res.status() !== 200) bad.push(`${res.status()} /${lang}${route}`);
      // A missing page that redirects to the home page still answers 200 in the end.
      else if (endedOnHome(`/${lang}${route}`, res.url(), ALL_LANGS)) bad.push(`/${lang}${route} → ${new URL(res.url()).pathname} (home page)`);
    }
    expect(bad).toEqual([]);
  });
}

test('no amount is missing next to a currency (home page)', async ({ page, site }) => {
  await gotoSettled(page, `/${site.defaultLanguage}`);
  await page.waitForTimeout(6000);
  const bare = await page.evaluate(bareCurrencyCodes, FIAT_CODES);
  await attachJson('bare-currency-codes.json', bare);
  if (bare.length) await attachMarked(page, 'currency', bare.map((b) => b.code));
  expect(bare, 'currency shown without an amount').toEqual([]);
});

test('unknown URL answers 404', async ({ request, site }) => {
  const path = `/${site.defaultLanguage}/qa-check-missing-page-${Date.now()}`;
  const res = await request.get(path, { maxRedirects: 0, timeout: 60_000 });
  const where = res.headers()['location'] ? ` → redirects to ${res.headers()['location']}` : '';
  // A 200 page or a redirect to home ("soft 404") hides broken links and hurts SEO.
  expect(res.status(), `${path} answered ${res.status()}${where}`).toBe(404);
});

test('hreflang alternates are declared', async ({ page, request, site }) => {
  test.skip(site.languages.length < 2, 'single-language site');
  await skipMedia(page);
  await gotoSettled(page, `/${site.defaultLanguage}`);
  // The frontend re-routes itself right after load: poll instead of reading once.
  const tags = page.locator('link[rel="alternate"][hreflang]');
  await expect.poll(() => tags.count().catch(() => 0), { timeout: 20_000 }).toBeGreaterThan(0).catch(() => {});
  const links = await tags.evaluateAll((els) => els.map((e) => ({ lang: e.getAttribute('hreflang') ?? '', href: e.getAttribute('href') ?? '' })));
  await attachJson('hreflang.json', links);
  expect(links.length, 'the page has no hreflang tags').toBeGreaterThan(0);

  const bad = hreflangProblems(links, site.languages);
  // The address must also open, and not send the visitor to another language.
  for (const { lang, href } of links.filter((x) => /^https?:/i.test(x.href) && URL.canParse(x.href))) {
    const res = await request.get(href, { maxRedirects: 5, timeout: 60_000 });
    const status = res.status();
    if (status === 403 || status === 429) test.info().annotations.push({ type: 'hreflang-not-checked', description: `${lang} ${href}: ${status}` });
    else if (status !== 200) bad.push(`${lang}: answers ${status}: ${href}`);
    else {
      const [from, to] = [langOfUrl(href, ALL_LANGS), langOfUrl(res.url(), ALL_LANGS)];
      if (from && to && from !== to) bad.push(`${lang}: redirects to the ${to} version: ${href}`);
    }
  }
  expect(bad, 'wrong hreflang tags').toEqual([]);
});

test('TLS certificate is valid for 14+ more days', async ({ site }) => {
  const host = new URL(site.baseUrl).hostname;
  const validTo = await new Promise<Date>((resolve, reject) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 15_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      resolve(new Date(cert.valid_to));
    });
    socket.on('error', reject);
    socket.on('timeout', () => reject(new Error(`TLS timeout for ${host}`)));
  });
  const days = (validTo.getTime() - Date.now()) / 86_400_000;
  test.info().annotations.push({ type: 'cert-valid-to', description: validTo.toISOString() });
  expect(days, `certificate of ${host} expires ${validTo.toISOString()}`).toBeGreaterThan(14);
});
