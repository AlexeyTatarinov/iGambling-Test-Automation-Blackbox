import { expect, test } from '@playwright/test';
import { validatePromotions, type PromoItem } from '../../lib/promotions';

const item = (over: Partial<PromoItem> & { title: string; main?: object; until?: string }): PromoItem => ({
  id: over.id ?? '1',
  type: 'sport',
  moduleType: over.moduleType ?? 'FreeBet',
  status: 'available',
  configuration: {
    title: { text: over.title },
    timer: { date: over.until ?? '2030-01-01T00:00:00Z' },
    section: { type: 'condition', data: { main: over.main as never } },
    navigation: { webLink: { href: '/promo/x' } },
  },
});

const now = new Date('2026-12-17T12:00:00Z');

test('flags a freebet in another currency (seen in production)', () => {
  const issues = validatePromotions(
    [item({ title: '1500  ARS Apuesta gratuita en deportes', main: { type: 'currency', currency: 'ARS', value: '1500' } })],
    { accountCurrency: 'COP', now },
  );
  expect(issues.map((i) => i.problem)).toEqual([
    'double space in title',
    'title shows ARS, account currency is COP',
    'main amount "" is in ARS, account currency is COP',
  ]);
});

test('accepts a correct offer', () => {
  const issues = validatePromotions(
    [item({ title: '50 Giros Gratis en Sugar Rush 1000', main: { type: 'currency', currency: 'COP', value: '700' } })],
    { accountCurrency: 'COP', now },
  );
  expect(issues).toEqual([]);
});

test('amount in title must match the offer amount', () => {
  const issues = validatePromotions(
    [item({ title: '2000 COP Apuesta gratuita', main: { type: 'currency', currency: 'COP', value: '1500' } })],
    { accountCurrency: 'COP', now },
  );
  expect(issues.map((i) => i.problem)).toEqual(['title says 2000 COP but the offer amount is 1500']);
});

test('expired, duplicated and placeholder offers', () => {
  const main = { type: 'currency', currency: 'COP', value: '1500' };
  const issues = validatePromotions(
    [
      item({ id: 'a', title: 'Bono %d', main }),
      item({ id: 'b', title: 'Free bet', main, until: '2026-12-01T00:00:00Z' }),
      item({ id: 'c', title: 'Free bet', main }),
    ],
    { accountCurrency: 'COP', now },
  );
  expect(issues.map((i) => `${i.id}: ${i.problem}`)).toEqual([
    'a: unresolved placeholder in title',
    'b: offer still shown after it expired at 2026-12-01T00:00:00Z',
    'c: same offer as item b',
  ]);
});
