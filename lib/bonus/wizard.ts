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
  accounts: (site: string) => { id: string; playerId?: string }[];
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
  /** Turns an accepted typed answer into the value of the field. */
  read?: (text: string, v: Values, c: WizardContext) => string;
}

const same = (...labels: string[]): Option[] => labels.map((l) => ({ label: l, value: l }));
const skip: Option = { label: 'Пропустить', value: '' };
const isSpins = (v: Values) => v.kind === 'фриспины';
const byDeposit = (v: Values) => v.kind === 'бонус к депозиту';
const accountOptions = (v: Values, c: WizardContext): Option[] => c.accounts(v.site).map((a) => ({ label: a.playerId ? `${a.id} (ID ${a.playerId})` : a.id, value: a.id }));
/** An account by its name in the pool or by the player's number on the site. */
const findAccount = (text: string, v: Values, c: WizardContext) => c.accounts(v.site).find((a) => a.playerId === text || a.id.toLowerCase() === text.toLowerCase())?.id;
const knownAccount = (text: string, v: Values, c: WizardContext) => (findAccount(text, v, c) ? undefined : 'Такого аккаунта у бота нет: он заходит только в тестовые аккаунты из своего списка (/pool)');
const byField = (key: string) => (text: string, _v: Values, c: WizardContext) => fieldError(key, text, c.sites);

const STEPS: Step[] = [
  {
    key: 'kind',
    title: 'Тип бонуса',
    ask: () => 'Какой тип бонуса проверить?',
    options: () => [
      { label: 'Фриспины', value: 'фриспины' },
      { label: 'Бонус к депозиту', value: 'бонус к депозиту' },
      { label: 'Бонусные деньги', value: 'деньги' },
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
    ask: () => 'Как игрок получит бонус?',
    options: () => [
      { label: 'Выдан вручную', value: 'вручную' },
      { label: 'Промокод', value: 'промокод' },
      { label: 'Акция на сайте', value: 'акция' },
    ],
    closed: true,
    when: (v) => !byDeposit(v),
  },
  {
    key: 'account',
    title: 'Аккаунт',
    ask: () => 'На какой тестовый аккаунт выдан? Выберите или напишите ID игрока.',
    options: (v, c) => [{ label: 'На все аккаунты', value: 'группа' }, ...accountOptions(v, c)],
    when: (v) => !byDeposit(v) && v.how === 'вручную',
    check: knownAccount,
    read: (t, v, c) => findAccount(t, v, c)!,
  },
  {
    key: 'depositTo',
    title: 'Аккаунт',
    ask: () => 'На каком тестовом аккаунте проверяем? Выберите или напишите ID игрока.',
    options: accountOptions,
    when: byDeposit,
    check: knownAccount,
    read: (t, v, c) => findAccount(t, v, c)!,
  },
  { key: 'deposit', title: 'Депозит', ask: () => 'Какой депозит начисляем для проверки? Напишите сумму.', when: byDeposit, check: byField('deposit') },
  { key: 'percent', title: 'Процент', ask: () => 'Какой процент бонуса от депозита?', options: () => same('50', '100', '150', '200'), when: byDeposit, check: byField('percent') },
  { key: 'maxBonus', title: 'Макс. бонус', ask: () => 'Есть потолок бонуса? Напишите сумму.', options: () => [{ label: 'Нет', value: '' }], when: byDeposit, check: byField('maxBonus') },
  {
    key: 'code',
    title: 'Промокод',
    ask: () => 'Напишите промокод.',
    when: (v) => !byDeposit(v) && v.how === 'промокод',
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
    ask: (v) => (v.kind === 'деньги' ? 'Сколько бонусных денег должно прийти на счёт?' : v.kind === 'фрибет' ? 'Сумма фрибета?' : 'Сколько коинов?'),
    when: (v) => !isSpins(v) && !byDeposit(v),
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
  {
    key: 'funded',
    title: 'Деньги начислены',
    ask: () => 'Депозит уже начислен на этот аккаунт?',
    options: () => [
      { label: 'Да, начислен', value: 'да' },
      { label: 'Ещё нет', value: 'нет' },
    ],
    closed: true,
    when: byDeposit,
  },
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
      this.set(q.key, step.read?.(value, this.values, this.context) ?? value);
      return undefined;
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
    if (key === 'site') for (const k of ['account', 'depositTo', 'game']) this.answered.delete(k);
  }

  result(): { request?: BonusRequest; errors: string[] } {
    const active = new Set(this.steps().map((s) => s.key));
    const v = Object.fromEntries(Object.entries(this.values).filter(([k]) => active.has(k)));
    const { how, account, depositTo, code, ...fields } = v;
    fields.source = depositTo ? `депозит ${depositTo}` : how === 'вручную' ? `вручную ${account}` : how === 'промокод' ? `промокод ${code}` : 'акция';
    fields.wager ??= 'нет';
    if (isSpins(v)) fields.winningsTo ??= 'бонус';
    return parseRequest(joinFields(fields), this.context.sites);
  }
}
