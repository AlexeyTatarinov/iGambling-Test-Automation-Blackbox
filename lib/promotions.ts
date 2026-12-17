import { FIAT_CODES, parseNumber } from './money';

export const PROMO_URL = /\/apg\/v1\/promotions\/v1\/visual-items/;

interface SectionValue {
  type: string;
  currency?: string;
  value: string;
  text?: string;
}

/** An item of GET /apg/v1/promotions/v1/visual-items (only the fields we check). */
export interface PromoItem {
  id: string;
  type: string;
  moduleType: string;
  status: string;
  configuration: {
    title?: { text: string } | null;
    timer?: { date: string } | null;
    section?: { type: string; data: { main?: SectionValue; secondary?: SectionValue } } | null;
    navigation?: { webLink?: { href?: string; hasLink?: boolean } } | null;
  };
}

export interface PromoIssue {
  severity: 'error' | 'warning';
  id: string;
  title: string;
  problem: string;
}

export function validatePromotions(
  items: PromoItem[],
  ctx: { accountCurrency: string; now?: Date },
): PromoIssue[] {
  const now = ctx.now ?? new Date();
  const issues: PromoIssue[] = [];
  const seen = new Map<string, string>();

  for (const item of items) {
    const title = item.configuration.title?.text ?? '';
    const add = (severity: PromoIssue['severity'], problem: string) =>
      issues.push({ severity, id: item.id, title, problem });

    if (!title.trim()) add('error', 'empty title');
    if (/\s{2,}/.test(title)) add('warning', 'double space in title');
    if (/%[sd]|\{\{?[\w.]+\}?\}|\bundefined\b|\bnull\b|\bNaN\b/.test(title)) add('error', 'unresolved placeholder in title');

    for (const code of title.match(new RegExp(`\\b(${FIAT_CODES.join('|')})\\b`, 'g')) ?? []) {
      if (code !== ctx.accountCurrency) add('error', `title shows ${code}, account currency is ${ctx.accountCurrency}`);
    }

    const { main, secondary } = item.configuration.section?.data ?? {};
    for (const [slot, v] of [['main', main], ['secondary', secondary]] as const) {
      if (!v || v.type !== 'currency') continue;
      if (v.currency !== ctx.accountCurrency) {
        add('error', `${slot} amount "${v.text ?? ''}" is in ${v.currency}, account currency is ${ctx.accountCurrency}`);
      }
      if (!(Number(v.value) > 0)) add('error', `${slot} amount "${v.text ?? ''}" is not positive: ${v.value}`);
    }

    // "1500 ARS Apuesta gratuita": the number next to the currency must equal the main amount.
    if (main?.type === 'currency') {
      const m = title.match(/(\d[\d.,\s]*\d|\d)\s*([A-Z]{3})\b/);
      if (m && m[2] === main.currency && parseNumber(m[1]) !== Number(main.value)) {
        add('error', `title says ${m[1].trim()} ${m[2]} but the offer amount is ${main.value}`);
      }
    }

    const until = item.configuration.timer?.date;
    if (until && new Date(until) < now) add('error', `offer still shown after it expired at ${until}`);
    if (!item.configuration.navigation?.webLink?.href) add('warning', 'offer has no link');

    const key = [item.moduleType, title.replace(/\s+/g, ' '), main?.value, main?.currency].join('|');
    const first = seen.get(key);
    if (first) add('warning', `same offer as item ${first}`);
    else seen.set(key, item.id);
  }
  return issues;
}
