/** Report as plain text for Telegram and the terminal. No addresses, tokens or logins in it. */
import type { AccountStatus, Account, Check } from './pool';
import { titleOf } from './request';
import type { CheckReport, Shot, Verdict } from './types';

export const VERDICT_TEXT: Record<Verdict, string> = {
  passed: '✅ Проверено, всё верно',
  'bonus-bug': '🔴 Баг бонуса',
  'text-bug': '🟠 Бонус работает, но текст карточки не совпадает',
  partial: '🟡 Проверено частично',
  'not-verified': '⚪ Не проверено',
  stopped: '🛑 Остановлено защитой',
};
const ICON = { ok: '✓', bug: '✗', text: '✗', warn: '!', partial: '~' } as const;
const CLEANUP: Record<CheckReport['cleanup'], string> = {
  clean: 'бонус убран, аккаунт свободен',
  failed: 'бонус убрать не удалось, попробую ещё раз позже',
  kept: 'бонус оставлен для разбора на 2 часа',
  'not-needed': '',
};

export function reportText(check: Check, r: CheckReport): string {
  const order = { bug: 0, text: 1, partial: 2, warn: 3, ok: 4 };
  const lines = [...r.findings].sort((a, b) => order[a.level] - order[b.level]).map((f) => `${ICON[f.level]} ${f.text}`);
  return [
    `${VERDICT_TEXT[r.verdict]}`,
    `№${check.id}, ${check.site}: ${titleOf(check.request)}${check.account ? `, аккаунт ${check.account}` : ''}`,
    r.reason ? `Почему закончено: ${r.reason}` : undefined,
    '',
    ...lines,
    '',
    r.cleanup !== 'not-needed' ? `Уборка: ${CLEANUP[r.cleanup]}` : undefined,
    `Заняло ${Math.floor(r.seconds / 60)} мин ${r.seconds % 60} с`,
  ]
    .filter((l) => l !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** Pictures for the chat: those of bugs first, then the latest ordinary ones up to four. */
export function pickShots(shots: Shot[]): Shot[] {
  const bugs = shots.filter((s) => s.note).slice(0, 6);
  const rest = 4 - bugs.length;
  return [...bugs, ...(rest > 0 ? shots.filter((s) => !s.note).slice(-rest) : [])];
}

const STATUS: Record<AccountStatus, string> = { free: 'свободен', busy: 'занят', cleanup: 'требует уборки', review: 'оставлен для разбора', out: 'выведен' };

export function poolText(accounts: Account[]): string {
  if (!accounts.length) return 'В пуле нет аккаунтов.';
  const lines = accounts.map((a) => {
    const money = a.hasRealMoney ? ', есть реальные деньги — обнулите в бэк-офисе' : '';
    const until = a.until ? ` до ${a.until.slice(11, 16)} UTC` : '';
    return `• ${a.id}${a.playerId ? `, ID ${a.playerId}` : ''} (${a.site}): ${STATUS[a.status]}${until}${money}${a.note ? ` — ${a.note}` : ''}`;
  });
  const dirty = accounts.filter((a) => a.hasRealMoney).length;
  if (dirty * 2 > accounts.length) lines.push('', `⚠️ Реальные деньги на ${dirty} из ${accounts.length} аккаунтов: отыгрыш скоро будет не на чем проверять.`);
  return lines.join('\n');
}
