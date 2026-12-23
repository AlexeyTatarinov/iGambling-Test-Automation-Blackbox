/** Compares what the player reads on the bonus card with the request. Without AI: a bug only on a clear contradiction. */
import type { Lang } from '../../config/sites';
import { detectTextIssues } from '../i18n';
import { parseNumber } from '../money';
import type { BonusRequest, Finding } from './types';

const N = String.raw`(\d[\d.,]*\d|\d)`;
const WAGER_WORD = String.raw`(?:rollover|wager(?:ing)?|requisitos? de apuesta|requisitos? de aposta|apostar|apuesta)`;
const PATTERNS = {
  spins: [new RegExp(String.raw`${N}\s*(?:giros|tiradas|rodadas|free ?spins|spins)`, 'gi')],
  wager: [
    new RegExp(String.raw`${WAGER_WORD}[^.\n\d]{0,40}?[x×]\s*${N}`, 'gi'),
    new RegExp(String.raw`${WAGER_WORD}[^.\n\d]{0,40}?${N}\s*(?:x\b|veces|vezes|times)`, 'gi'),
    new RegExp(String.raw`(?:\bx\s*${N}|\b${N}\s*x)\s*(?:de\s+)?${WAGER_WORD}`, 'gi'),
  ],
  percent: [new RegExp(String.raw`${N}\s*%`, 'g')],
  maxBonus: [new RegExp(String.raw`(?:max(?:imum)?\.? bonus|bono m[aá]ximo|m[aá]ximo de bono|b[oôó]nus m[aá]ximo)[^.\d]{0,30}?${N}`, 'gi')],
  maxWin: [new RegExp(String.raw`(?:ganancia m[aá]xima|m[aá]ximo de ganancia|ganho m[aá]ximo|max(?:imum)?\.? win(?:nings)?)[^.\n\d]{0,30}?${N}`, 'gi')],
};

interface Found {
  value: number;
  /** The words it was read from. */
  seen: string;
}

function numbers(text: string, patterns: RegExp[]): Found[] {
  const out = new Map<number, string>();
  for (const rx of patterns)
    for (const m of text.matchAll(rx)) {
      const value = parseNumber((m[1] ?? m[2])!);
      if (!out.has(value)) out.set(value, m[0]);
    }
  return [...out].map(([value, seen]) => ({ value, seen }));
}

/** The wagering multiplier alone: many cards show it only once the free spins are over. */
export function cardWager(text: string): Found | undefined {
  const found = numbers(text, PATTERNS.wager);
  return found.length === 1 ? found[0] : undefined;
}

export function compareCardText(text: string, req: BonusRequest, lang: Lang): Finding[] {
  const out: Finding[] = [];
  const check = (what: string, expected: number | undefined, patterns: RegExp[]) => {
    if (!expected) return;
    const found = numbers(text, patterns);
    if (found.length === 1 && found[0].value === expected) out.push({ level: 'ok', text: `текст карточки: ${what} ${expected}` });
    else if (found.length === 1) out.push({ level: 'text', text: `текст карточки: ${what} ${found[0].value}, а в заявке ${expected}`, seen: found[0].seen });
    else out.push({ level: 'warn', text: `текст карточки: не удалось однозначно прочитать «${what}», сверьте по скриншоту` });
  };
  check('спинов', req.spins, PATTERNS.spins);
  check('вейджер', req.wager, PATTERNS.wager);
  check('процент', req.percent, PATTERNS.percent);
  check('макс. бонус', req.maxBonus, PATTERNS.maxBonus);
  check('макс. выигрыш', req.maxWin, PATTERNS.maxWin);
  // The bonus name is written by CRM and may be in any language.
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && l !== req.name);
  for (const i of detectTextIssues(lines, lang)) out.push({ level: 'text', text: `текст карточки: ${i.problem === 'placeholder or technical value in UI' ? 'техническая заглушка' : i.problem.startsWith('looks like an') ? 'непереведённый ключ' : 'похоже на другой язык'}: «${i.text.slice(0, 80)}»`, seen: i.text });
  return out;
}
