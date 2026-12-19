import { expect, test } from '@playwright/test';
import { endedOnHome, hreflangProblems } from '../../lib/page-checks';

const langs = ['es', 'pt', 'en'];
const at = (p: string) => `https://demo.example${p}`;

test('an inner page that ends on the home page is missing', () => {
  expect(endedOnHome('/es/promo', at('/es/'), langs)).toBe(true);
  expect(endedOnHome('/es/promo', at('/'), langs)).toBe(true);
  expect(endedOnHome('/es/promo', at('/en?from=promo'), langs)).toBe(true);
  expect(endedOnHome('/es/promo', at('/es/promo/'), langs)).toBe(false);
  expect(endedOnHome('/es/casino/slots', at('/es/casino'), langs)).toBe(false);
  // The home page itself may redirect to itself.
  expect(endedOnHome('/es', at('/es/'), langs)).toBe(false);
});

test('hreflang tags must cover every language and lead to it', () => {
  const good = langs.map((l) => ({ lang: l, href: at(`/${l}`) }));
  expect(hreflangProblems(good, langs)).toEqual([]);
  expect(hreflangProblems([{ lang: 'es-CO', href: at('/es') }, ...good.slice(1), { lang: 'x-default', href: at('/es') }], langs)).toEqual([]);
  // The old check passed this: three tags, all to the same page.
  expect(hreflangProblems(langs.map((l) => ({ lang: l, href: at('/es') })), langs)).toEqual([
    'pt: leads to the es version: https://demo.example/es',
    'en: leads to the es version: https://demo.example/es',
  ]);
  expect(hreflangProblems([good[0], good[1], { lang: 'en', href: '/en' }], langs)).toEqual(['en: not a full address: /en']);
  expect(hreflangProblems(good.slice(0, 2), langs)).toEqual(['en: no tag']);
  expect(hreflangProblems([...good, { lang: 'en', href: at('/en/promo') }], langs)).toHaveLength(1);
});
