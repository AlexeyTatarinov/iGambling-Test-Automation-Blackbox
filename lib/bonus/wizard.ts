/**
 * The dialogue after /start: one question at a time, buttons where the answers
 * are known. Pure logic, no Telegram: answers are collected as fields of the
 * request template, so both ways of asking share the same checks.
 */
import { fieldError, joinFields, parseRequest } from './request';
import type { BonusRequest } from './types';

export interface WizardContext {
  sites: string[];
  /** Accounts of the pool by site. */
  accounts: (site: string) => string[];
  /** Games described in the site's profile. */
  games: (site: string) => string[];
}

type Values = Record<string, string>;
interface Option {
  label: string;
  /** '' = skip the question. */
  value: string;
}
interface Step {
  key: string;
  /** Short name for the "what to correct" buttons. */
  title: string;
  ask: (v: Values) => string;
  options?: (v: Values, c: WizardContext) => Option[];
  /** Buttons only: a typed answer is not accepted. */
  closed?: boolean;
  when?: (v: Values) => boolean;
  check?: (text: string, v: Values, c: WizardContext) => string | undefined;
}

const same = (...labels: string[]): Option[] => labels.map((l) => ({ label: l, value: l }));
const skip: Option = { label: 'Пропустить', value: '' };
const isSpins = (v: Values) => v.kind === 'фриспины';
const byField = (key: string) => (text: string, _v: Values, c: WizardContext) => fieldError(key, text, c.sites);

const STEPS: Step[] = [
  {
    key: 'kind',
    title: 'Тип бонуса',
    ask: () => 'Какой тип бонуса проверить?',
    options: () => [
      { label: 'Фриспины', value: 'фриспины' },
      { label: 'Бонус к депозиту', value: 'бонус к депозиту' },
      { label: 'Фрибет', value: 'фрибет' },
      { label: 'Коины', value: 'коины' },
    ],
    closed: true,
  },
  { key: 'site', title: 'Сайт', ask: () => 'На каком сайте?', options: (_v, c) => same(...c.sites), closed: true },
  { key: 'nodeId', title: 'ID ноды', ask: () => 'Напишите ID promotion-ноды в CRM.', check: byField('nodeId') },
  {
    key: 'name',
    title: 'Название',
    ask: () => 'Как бонус называется на карточке у игрока? Скопируйте точно: по названию бот найдёт карточку, если сайт не показывает ID ноды.',
    options: () => [skip],
    check: byField('name'),
  },
  {
    key: 'how',
    title: 'Как выдан',
    ask: (v) => (v.kind === 'бонус к депозиту' ? 'Как игрок получит бонус? Депозит бот не делает, поэтому бонус надо выдать на аккаунт вручную или дать промокод без депозита.' : 'Как игрок получит бонус?'),
    options: () => [
      { label: 'Выдан вручную', value: 'вручную' },
      { label: 'Промокод', value: 'промокод' },
      { label: 'Акция на сайте', value: 'акция' },
    ],
    closed: true,
  },
  {
    key: 'account',
    title: 'Аккаунт',
    ask: () => 'На какой тестовый аккаунт выдан?',
    options: (v, c) => [{ label: 'На все аккаунты', value: 'группа' }, ...same(...c.accounts(v.site))],
    closed: true,
    when: (v) => v.how === 'вручную',
  },
  {
    key: 'code',
    title: 'Промокод',
    ask: () => 'Напишите промокод.',
    when: (v) => v.how === 'промокод',
    check: (t) => (/^\S+$/.test(t) ? undefined : 'Промокод пишется без пробелов'),
  },
  {
    key: 'game',
    title: 'Игра',
    ask: () => 'В какой игре фриспины? Выберите или напишите название.',
    options: (v, c) => same(...c.games(v.site).slice(0, 12)),
    when: isSpins,
    check: byField('game'),
  },
  { key: 'spins', title: 'Количество фриспинов', ask: () => 'Сколько фриспинов?', options: () => same('10', '20', '30', '50', '100'), when: isSpins, check: byField('spins') },
  { key: 'spinValue', title: 'Номинал спина', ask: () => 'Номинал одного спина?', options: () => [skip], when: isSpins, check: byField('spinValue') },
  {
    key: 'amount',
    title: 'Сумма',
    ask: (v) => (v.kind === 'бонус к депозиту' ? 'Сколько бонусных денег должно прийти на счёт?' : v.kind === 'фрибет' ? 'Сумма фрибета?' : 'Сколько коинов?'),
    when: (v) => !isSpins(v),
    check: byField('amount'),
  },
  {
    key: 'wager',
    title: 'Вейджер',
    ask: () => 'Какой множитель вейджера? Например, 35.',
    options: () => [{ label: 'Без вейджера', value: 'нет' }],
    when: (v) => v.kind !== 'коины',
    check: byField('wager'),
  },
  {
    key: 'winningsTo',
    title: 'Куда идёт выигрыш',
    ask: () => 'На какой счёт идёт выигрыш с фриспинов?',
    options: () => [
      { label: 'Бонусный', value: 'бонус' },
      { label: 'Реальный', value: 'реальный' },
    ],
    closed: true,
    // With wagering the winnings can only be bonus money.
    when: (v) => isSpins(v) && v.wager === 'нет',
  },
  { key: 'maxWin', title: 'Макс. выигрыш', ask: () => 'Есть потолок выигрыша? Напишите сумму.', options: () => [{ label: 'Нет', value: '' }], when: isSpins, check: byField('maxWin') },
];

export interface Question {
  key: string;
  text: string;
  options: Option[];
  /** Whether a typed answer is expected. */
  typed: boolean;
}

export class Wizard {
  private readonly values: Values = {};
  /** Asked and answered, also with "skip". */
  private readonly answered = new Set<string>();
  touched = Date.now();

  constructor(private readonly context: WizardContext) {
    if (context.sites.length === 1) this.set('site', context.sites[0]);
  }

  private set(key: string, value: string): void {
    this.values[key] = value;
    this.answered.add(key);
  }

  private steps(): Step[] {
    return STEPS.filter((s) => !s.when || s.when(this.values));
  }

  /** The next question; undefined = everything is answered. */
  question(): Question | undefined {
    const s = this.steps().find((x) => !this.answered.has(x.key));
    return s && { key: s.key, text: s.ask(this.values), options: s.options?.(this.values, this.context) ?? [], typed: !s.closed };
  }

  /** Takes an answer to the current question; returns what is wrong with it. */
  answer(text: string, fromButton = false): string | undefined {
    this.touched = Date.now();
    const q = this.question();
    if (!q) return undefined;
    const step = STEPS.find((s) => s.key === q.key)!;
    const value = text.trim();
    if (!fromButton) {
      const option = q.options.find((o) => o.label.toLowerCase() === value.toLowerCase());
      if (option) return this.answer(option.value, true);
      if (step.closed) return 'Выберите ответ кнопкой';
      if (!value) return 'Пустой ответ';
      const error = step.check?.(value, this.values, this.context);
      if (error) return error;
    }
    this.set(q.key, value);
    return undefined;
  }

  /** Steps that can be asked again. */
  editable(): { key: string; title: string }[] {
    return this.steps()
      .filter((s) => s.key !== 'site' || this.context.sites.length > 1)
      .map(({ key, title }) => ({ key, title }));
  }

  reopen(key: string): void {
    this.touched = Date.now();
    this.answered.delete(key);
    // Accounts and games belong to a site.
    if (key === 'site') for (const k of ['account', 'game']) this.answered.delete(k);
  }

  result(): { request?: BonusRequest; errors: string[] } {
    const active = new Set(this.steps().map((s) => s.key));
    const v = Object.fromEntries(Object.entries(this.values).filter(([k]) => active.has(k)));
    const { how, account, code, ...fields } = v;
    fields.source = how === 'вручную' ? `вручную ${account}` : how === 'промокод' ? `промокод ${code}` : 'акция';
    fields.wager ??= 'нет';
    if (isSpins(v)) fields.winningsTo ??= 'бонус';
    return parseRequest(joinFields(fields), this.context.sites);
  }
}
