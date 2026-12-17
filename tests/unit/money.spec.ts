import { expect, test } from '@playwright/test';
import { parseMoney, parseNumber, roundMoney, thousandsStyle } from '../../lib/money';

test('parses every number format seen on the sites', () => {
  expect(parseNumber('184380')).toBe(184380);
  expect(parseNumber('184380.00')).toBe(184380);
  expect(parseNumber('50.000')).toBe(50000);
  expect(parseNumber('18 000')).toBe(18000);
  expect(parseNumber('18 000')).toBe(18000);
  expect(parseNumber('1.234,56')).toBe(1234.56);
  expect(parseNumber('1,234.56')).toBe(1234.56);
  expect(parseNumber('2.50')).toBe(2.5);
  expect(parseNumber('997,5')).toBe(997.5);
  expect(parseNumber('1.000.000')).toBe(1_000_000);
  expect(parseNumber('-1.500')).toBe(-1500);
});

test('parseMoney takes amount and currency', () => {
  expect(parseMoney('184380 COP')).toEqual({ amount: 184380, currency: 'COP' });
  expect(parseMoney('41.620 ARS')).toEqual({ amount: 41620, currency: 'ARS' });
  expect(parseMoney('R$ 1.234,56')).toEqual({ amount: 1234.56, currency: 'BRL' });
  expect(parseMoney('USD')).toBeNull();
});

test('thousandsStyle tells the separators apart', () => {
  expect(thousandsStyle('18 000 COP')).toBe('space');
  expect(thousandsStyle('50.000 COP')).toBe('.');
  expect(thousandsStyle('1,234.56 MXN')).toBe(',');
  expect(thousandsStyle('184380 COP')).toBe('none');
  expect(thousandsStyle('184380.00 COP')).toBe('none');
  expect(thousandsStyle('700 COP')).toBeNull();
  // 4 digits without a separator are fine in es / pt; with one they still count.
  expect(thousandsStyle('1500 ARS Apuesta gratuita')).toBeNull();
  expect(thousandsStyle('1 500 ARS')).toBe('space');
  expect(thousandsStyle('184 380.00 COP')).toBe('space');
});

test('roundMoney rounds down to the currency precision', () => {
  expect(roundMoney(1234.567, 'MXN')).toBe(1234.56);
  expect(roundMoney(1234.9, 'COP')).toBe(1234);
  expect(roundMoney(0.1 + 0.2, 'BRL')).toBe(0.3);
});
