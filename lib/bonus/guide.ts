/** Steps of a recorded walkthrough, told to the player one at a time. Each Enter becomes a mark in the recording. */
export type GuideKind = 'freespins' | 'money' | 'crash';

export interface GuideStep {
  /** Name of the mark; stays the same in every recording. */
  key: string;
  ask: string;
  /** An answer to type instead of a bare Enter. */
  answer?: 'id';
}

export const GUIDE_KINDS: [GuideKind, string][] = [
  ['freespins', 'фриспины'],
  ['money', 'бонусные деньги'],
  ['crash', 'бонусные деньги, отыгрыш в краш-игре'],
];

const START: GuideStep[] = [
  { key: 'login', ask: 'Войдите в тестовый аккаунт в открывшемся окне. Дождитесь, пока виден баланс. Реальных денег на нём быть не должно.' },
  { key: 'node', ask: 'Напишите ID promotion-ноды из CRM и нажмите Enter. Если не знаете, просто Enter.', answer: 'id' },
  { key: 'card', ask: 'Откройте страницу с бонусами, чтобы была видна карточка нового бонуса. Пока не активируйте.' },
  { key: 'terms', ask: 'Откройте полные условия бонуса, если они есть. Если нет, просто Enter.' },
  { key: 'activated', ask: 'Активируйте бонус. Дождитесь, пока он станет активным.' },
];
const SPINS: GuideStep[] = [
  { key: 'game-opened', ask: 'Откройте игру с фриспинами. Дождитесь загрузки, закройте заставки, но спин ещё не нажимайте.' },
  { key: 'first-spin', ask: 'Сделайте ОДИН спин и дождитесь его конца.' },
  { key: 'spins-done', ask: 'Докрутите фриспины до конца. Лучше нажимать спин самому, без автоигры. Остановитесь на окне с итогом.' },
  { key: 'winnings', ask: 'Закройте игру и откройте страницу с бонусами: должны быть видны выигрыш и вейджер.' },
];
const BETS: GuideStep[] = [
  { key: 'bet-game-opened', ask: 'Откройте обычный слот из тех, что идут в отыгрыш, и поставьте минимальную ставку. Спин ещё не нажимайте.' },
  { key: 'bets-done', ask: 'Сделайте 3 спина по одному, каждый до конца. Если бонусных денег не хватает, просто Enter.' },
];
const CRASH: GuideStep[] = [
  { key: 'bet-game-opened', ask: 'Откройте краш-игру и поставьте минимальную ставку. Кнопку ставки ещё не нажимайте.' },
  { key: 'crash-won', ask: 'Сделайте ставку и заберите выигрыш пораньше, около x1.2. Дождитесь конца раунда.' },
  { key: 'crash-lost', ask: 'Сделайте ещё одну ставку и НЕ забирайте выигрыш, пусть раунд проиграет.' },
  { key: 'crash-auto', ask: 'Если есть автовывод, включите его на x1.1 и сделайте одну ставку. Если нет, просто Enter.' },
];
const END: GuideStep[] = [
  { key: 'progress', ask: 'Закройте игру и откройте страницу с бонусами: должен быть виден прогресс отыгрыша.' },
  { key: 'cancelled', ask: 'Отмените бонус и подтвердите отмену. Дождитесь, пока он исчезнет.' },
  { key: 'end', ask: 'Обновите страницу с бонусами, чтобы был виден итоговый баланс.' },
];

export function guideSteps(kind: GuideKind): GuideStep[] {
  if (kind === 'freespins') return [...START, ...SPINS, ...BETS, ...END];
  return [...START, ...(kind === 'crash' ? CRASH : BETS), ...END];
}

export type GuideAction = { mark?: string; say: string; finish?: boolean };

/** Knows nothing about the browser: a typed line in, what to record and what to say out. */
export class Guide {
  private steps: GuideStep[] = [];
  private at = 0;
  kind?: GuideKind;

  constructor(kind?: GuideKind) {
    if (kind) this.choose(kind);
  }

  private choose(kind: GuideKind): void {
    this.kind = kind;
    this.steps = guideSteps(kind);
  }

  question(): string {
    if (!this.kind) return `Какой бонус записываем? Напишите номер и нажмите Enter:\n${GUIDE_KINDS.map(([, label], i) => `  ${i + 1} — ${label}`).join('\n')}`;
    const s = this.steps[this.at];
    return `\nШаг ${this.at + 1} из ${this.steps.length}. ${s.ask}${s.answer ? '' : '\n  Готово — нажмите Enter.'}`;
  }

  take(line: string, loggedIn = true): GuideAction {
    const text = line.trim();
    if (!this.kind) {
      const chosen = GUIDE_KINDS[Number(text) - 1];
      if (chosen) this.choose(chosen[0]);
      return { mark: chosen && `kind ${chosen[0]}`, say: this.question() };
    }
    const s = this.steps[this.at];
    // Anything typed is a remark about the current step, except where the step asks for it.
    if (text && !s.answer) return { mark: `note ${s.key}: ${text}`, say: '  Заметка записана. Шаг тот же, готово — Enter.' };
    if (text && !/^[\w-]{2,64}$/.test(text)) return { say: '  Нужен только ID, без пробелов. Если не знаете, просто Enter.' };
    if (s.key === 'login' && !loggedIn) return { say: '  Баланс ещё не пришёл. Войдите в аккаунт, дождитесь баланса и нажмите Enter.' };
    this.at++;
    const mark = s.answer ? (text ? `${s.key} id ${text}` : `${s.key} skipped`) : s.key;
    return this.at < this.steps.length ? { mark, say: this.question() } : { mark, say: '\nВсё записано, сохраняю.', finish: true };
  }
}
