import type { Page } from '@playwright/test';

/** Digits after the decimal point that a currency is expected to show/round to. */
export const CURRENCY_DECIMALS: Record<string, number> = {
  COP: 0,
  CLP: 0,
  ARS: 2,
  MXN: 2,
  BRL: 2,
  USD: 2,
  EUR: 2,
};

export const FIAT_CODES = ['ARS', 'BRL', 'CLP', 'COP', 'MXN', 'USD', 'EUR'];
const SPACES = /[\s  ]/g;

/**
 * Parses a number written in any of the formats the sites mix:
 * "184380", "184380.00", "50.000", "18 000", "1.234,56", "1,234.56", "2.50".
 * A single separator followed by exactly three digits is read as a thousands separator.
 */
export function parseNumber(raw: string): number {
  let s = raw.replace(SPACES, '');
  const negative = s.startsWith('-');
  if (negative) s = s.slice(1);
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let intPart = s;
  let frac = '';
  if (lastDot >= 0 && lastComma >= 0) {
    const d = Math.max(lastDot, lastComma);
    intPart = s.slice(0, d);
    frac = s.slice(d + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts = s.split(lastDot >= 0 ? '.' : ',');
    if (parts.length === 2 && parts[1].length !== 3) {
      intPart = parts[0];
      frac = parts[1];
    }
  }
  const n = Number(intPart.replace(/[.,]/g, '') + (frac ? `.${frac}` : ''));
  if (Number.isNaN(n)) throw new Error(`Cannot parse number from "${raw}"`);
  return negative ? -n : n;
}

/** "184380 COP" → { amount: 184380, currency: 'COP' }; null when there is no number. */
export function parseMoney(text: string): { amount: number; currency?: string } | null {
  const currency = text.match(/\b([A-Z]{3})\b/)?.[1] ?? (text.includes('R$') ? 'BRL' : undefined);
  const m = text.replace(/R\$|\$/g, '').match(/-?\d[\d.,\s  ]*\d|-?\d/);
  if (!m) return null;
  return { amount: parseNumber(m[0]), currency };
}

export type ThousandsStyle = '.' | ',' | 'space' | 'none';

/**
 * Which thousands separator an amount uses, or null when it cannot tell:
 * fewer than 4 digits, or exactly 4 digits without a separator ("1500"),
 * which Spanish and Portuguese style guides allow.
 */
export function thousandsStyle(text: string): ThousandsStyle | null {
  const num = text.match(/\d[\d.,\s  ]*\d|\d/)?.[0];
  if (!num) return null;
  // Drop a decimal tail: separator followed by 1-2 digits at the end.
  const intPart = num.replace(/[.,]\d{1,2}$/, '');
  const digits = intPart.replace(/\D/g, '').length;
  if (digits < 4) return null;
  if (/[\s  ]/.test(intPart)) return 'space';
  if (intPart.includes('.')) return '.';
  if (intPart.includes(',')) return ',';
  return digits >= 5 ? 'none' : null;
}

/**
 * Runs in the page: elements that show a bare currency code with no amount next
 * to it (e.g. "ID 66••••••9 COP" in the top wins block). Masked player IDs are ignored.
 */
export function bareCurrencyCodes({ codes, scrollTo }: { codes: string[]; scrollTo?: number }): { code: string; context: string }[] {
  const exact = new RegExp(`^(${codes.join('|')})$`);
  const bare = [...document.querySelectorAll('body *')]
    .filter((e) => e.children.length === 0 && exact.test((e.textContent ?? '').trim()))
    .map((e) => ({
      e,
      code: (e.textContent ?? '').trim(),
      context: ((e.parentElement as HTMLElement | null)?.innerText ?? '').replace(/\s+/g, ' ').trim(),
    }))
    .filter(({ code, context }) => !/\d/.test(context.replace(code, '').replace(/ID\s*\S*[•*]+\S*/gi, '')));
  if (scrollTo !== undefined && bare.length) bare[scrollTo % bare.length].e.scrollIntoView({ block: 'center', behavior: 'instant' });
  return bare.map(({ code, context }) => ({ code, context }));
}

/**
 * Codes that stay without an amount. The site fills amounts in only when their
 * block comes into view, so scroll to each one and give it time before reporting.
 */
export async function codesWithoutAmount(page: Page, waitMs = 20_000): Promise<{ code: string; context: string }[]> {
  const end = Date.now() + waitMs;
  for (let i = 0; ; i++) {
    const bare = await page.evaluate(bareCurrencyCodes, { codes: FIAT_CODES, scrollTo: i });
    if (!bare.length || Date.now() >= end) return bare;
    await page.waitForTimeout(1500);
  }
}

/** Rounds down to the currency's precision: platforms normally never round a bonus up. */
export function roundMoney(x: number, currency: string): number {
  const d = CURRENCY_DECIMALS[currency] ?? 2;
  const f = 10 ** d;
  return Math.floor(x * f + 1e-9) / f;
}
