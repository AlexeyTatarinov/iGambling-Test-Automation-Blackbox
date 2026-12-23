/** The strict request template: "Поле: значение" lines, in Russian or with English field names. */
import { parseNumber } from '../money';
import type { BonusKind, BonusRequest } from './types';

const FIELDS: [key: string, label: string, aliases: RegExp][] = [
  ['site', 'Сайт', /^(сайт|site)$/],
  ['nodeId', 'ID ноды', /^(id ноды|id|нода|node id|node)$/],
  ['name', 'Бонус', /^(бонус|название|bonus|name)$/],
  ['kind', 'Тип', /^(тип|type)$/],
  ['source', 'Получение', /^(получение|source)$/],
  ['game', 'Игра', /^(игра|game)$/],
  ['spins', 'Спины', /^(спины|фриспины|spins)$/],
  ['spinValue', 'Номинал', /^(номинал|spin value)$/],
  ['amount', 'Сумма', /^(сумма|amount)$/],
  ['deposit', 'Депозит', /^(депозит|deposit)$/],
  ['percent', 'Процент', /^(процент|percent)$/],
  ['maxBonus', 'Макс. бонус', /^(макс\.? бонус|максимальный бонус|max bonus)$/],
  ['funded', 'Начислено', /^(начислено|funded)$/],
  ['winningsTo', 'Выигрыш', /^(выигрыш|winnings)$/],
  ['wager', 'Вейджер', /^(вейджер|wager)$/],
  ['maxWin', 'Макс. выигрыш', /^(макс\.? выигрыш|максимальный выигрыш|max win)$/],
  ['maxBet', 'Макс. ставка', /^(макс\.? ставка|максимальная ставка|max bet)$/],
  ['activateHours', 'Срок активации', /^(срок активации|activate within)$/],
  ['wagerHours', 'Срок отыгрыша', /^(срок отыгрыша|wager within)$/],
  ['keepOnBug', 'Оставить при баге', /^(оставить при баге|keep on bug)$/],
];
const LABEL = Object.fromEntries(FIELDS.map(([k, l]) => [k, l]));

const KINDS: [BonusKind, string, RegExp][] = [
  ['freespins', 'фриспины', /^(фри-?спины|free ?spins)$/],
  ['money', 'деньги', /^(деньги|бонусные деньги|бонус к депозиту|money|deposit)$/],
  ['coins', 'коины', /^(коины|coins)$/],
  ['freebet', 'фрибет', /^(фри-?бет|free ?bet)$/],
];
export const kindLabel = (k: BonusKind) => KINDS.find(([x]) => x === k)![1];

export interface ParsedRequest {
  request?: BonusRequest;
  errors: string[];
  /** The template filled with what was understood, ready to correct and send again. */
  template: string;
}

export function parseRequest(text: string, sites: string[]): ParsedRequest {
  const raw: Record<string, string> = {};
  const errors: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('/')) continue;
    const m = /^([^:]+):(.*)$/.exec(s);
    const field = m && FIELDS.find(([, , rx]) => rx.test(m[1].trim().toLowerCase().replace(/ё/g, 'е')));
    if (!m || !field) errors.push(`не понимаю строку «${s.slice(0, 80)}»`);
    else if (raw[field[0]]) errors.push(`поле «${field[1]}» указано дважды`);
    else if (m[2].trim()) raw[field[0]] = m[2].trim();
  }

  const must = (key: string) => {
    if (!raw[key]) errors.push(`нет поля «${LABEL[key]}»`);
    return raw[key] ?? '';
  };
  const num = (key: string, required = false): number | undefined => {
    const v = required ? must(key) : raw[key];
    if (!v) return undefined;
    // "x35", "35x", "50.000 COP"
    const m = /^[xх]?\s*(\d[\d.,\s]*?)\s*(?:[xх%]|[a-z]{3}|r?\$)?$/i.exec(v);
    if (!m) {
      errors.push(`«${LABEL[key]}»: нужно число, а не «${v}»`);
      return undefined;
    }
    return parseNumber(m[1]);
  };
  const hours = (key: string): number | undefined => {
    const v = raw[key];
    if (!v) return undefined;
    const m = /^(\d+)\s*(ч|час|часа|часов|h|д|дн|день|дня|дней|d)\.?$/i.exec(v);
    if (!m) {
      errors.push(`«${LABEL[key]}»: напишите, например, «24 часа» или «7 дней»`);
      return undefined;
    }
    return Number(m[1]) * (/^[дd]/i.test(m[2]) ? 24 : 1);
  };

  const site = must('site');
  if (site && !sites.includes(site)) errors.push(`не знаю сайт «${site}»; есть: ${sites.join(', ')}`);
  const nodeId = raw.nodeId;
  if (nodeId && !/^[\w-]{1,64}$/.test(nodeId)) errors.push('«ID ноды»: только буквы, цифры, - и _, без пробелов');
  if (!nodeId && !raw.name) errors.push('нужно поле «ID ноды» или «Бонус»');

  const kindText = must('kind').toLowerCase();
  const kind = KINDS.find(([, , rx]) => rx.test(kindText))?.[0];
  if (kindText && !kind) errors.push(`«Тип»: одно из ${KINDS.map(([, l]) => l).join(', ')}`);

  const sourceText = must('source');
  let source: BonusRequest['source'] | undefined;
  let m: RegExpExecArray | null;
  if ((m = /^(?:вручную|manual)(?:\s+(\S+))?$/i.exec(sourceText))) {
    source = m[1] && !/^(группа|всем|group)$/i.test(m[1]) ? { type: 'manual', account: m[1] } : { type: 'manual' };
  } else if ((m = /^(?:промокод|promo ?code)\s+(\S+)$/i.exec(sourceText))) source = { type: 'promocode', code: m[1] };
  else if (/^(акция|promotion)$/i.test(sourceText)) source = { type: 'promotion' };
  else if ((m = /^(?:депозит|deposit)\s+(\S+)$/i.exec(sourceText))) source = { type: 'deposit', account: m[1] };
  else if (sourceText) errors.push('«Получение»: «вручную <аккаунт>», «вручную группа», «промокод <код>», «акция» или «депозит <аккаунт>»');

  let winningsTo: BonusRequest['winningsTo'];
  if (raw.winningsTo) {
    if (/^(бонус|на бонусный|bonus)/i.test(raw.winningsTo)) winningsTo = 'bonus';
    else if (/^(реал|на реальный|real)/i.test(raw.winningsTo)) winningsTo = 'real';
    else errors.push('«Выигрыш»: «бонус» или «реальный»');
  }

  const noWager = /^(нет|без вейджера|no)$/i.test(raw.wager ?? '');
  const wager = noWager ? 0 : num('wager', true);
  const isSpins = kind === 'freespins';
  const spins = num('spins', isSpins);
  if (spins !== undefined && (!Number.isInteger(spins) || spins < 1)) errors.push('«Спины»: целое число от 1');
  if (isSpins) must('game');
  if (isSpins && !raw.winningsTo) must('winningsTo');
  const byDeposit = source?.type === 'deposit';
  if (byDeposit && kind && kind !== 'money') errors.push('«Получение»: депозит бывает только у бонуса к депозиту');
  if (byDeposit && raw.amount) errors.push('«Сумма»: уберите, у бонуса к депозиту она считается из депозита и процента');
  const deposit = num('deposit', byDeposit);
  const percent = num('percent', byDeposit);
  const maxBonus = num('maxBonus');
  if (byDeposit && (deposit === 0 || percent === 0)) errors.push('«Депозит» и «Процент» должны быть больше нуля');
  const request = {
    site,
    name: raw.name ?? '',
    nodeId,
    kind,
    source,
    game: raw.game,
    spins,
    spinValue: num('spinValue'),
    amount: byDeposit ? Math.round(Math.min(((deposit ?? 0) * (percent ?? 0)) / 100, maxBonus ?? Infinity) * 100) / 100 : num('amount', kind === 'money'),
    deposit,
    percent,
    maxBonus,
    funded: byDeposit ? /^(да|yes)$/i.test(raw.funded ?? '') : undefined,
    winningsTo,
    wager,
    maxWin: num('maxWin'),
    maxBet: num('maxBet'),
    activateHours: hours('activateHours'),
    wagerHours: hours('wagerHours'),
    keepOnBug: /^(да|yes)$/i.test(raw.keepOnBug ?? ''),
  };
  if (winningsTo === 'real' && wager) errors.push('выигрыш на реальный счёт и вейджер вместе не бывают: исправьте одно из полей');

  const extra = [...(isSpins || !kind ? [] : ['spins', 'spinValue']), ...(byDeposit ? ['amount'] : ['deposit', 'percent', 'maxBonus', 'funded'])];
  const shown = FIELDS.filter(([k]) => !extra.includes(k) || raw[k]);
  const template = ['/test', ...shown.map(([k, l]) => `${l}: ${raw[k] ?? ''}`.trimEnd())].join('\n');
  return { request: errors.length ? undefined : (request as BonusRequest), errors, template };
}

export function emptyTemplate(site = ''): string {
  return [
    '/test',
    `Сайт: ${site}`,
    'ID ноды:',
    'Бонус: точное название',
    'Тип: фриспины',
    'Получение: вручную группа',
    'Игра: адрес-игры',
    'Спины: 10',
    'Номинал: 500',
    'Выигрыш: бонус',
    'Вейджер: 35',
    'Макс. выигрыш:',
    'Срок активации: 3 дня',
    'Срок отыгрыша: 7 дней',
  ].join('\n');
}

/** Whether the check has to place bets, so the account must hold no real money. */
export const needsBets = (r: BonusRequest) => r.wager > 0 || r.kind === 'coins';

/** The account a deposit has to be credited to; undefined = the bonus needs no deposit. */
export const depositAccount = (r: BonusRequest) => (r.source.type === 'deposit' ? r.source.account : undefined);

/** What to call the bonus in messages. */
export const titleOf = (r: Pick<BonusRequest, 'name' | 'nodeId'>) => (r.name ? `«${r.name}»` : `ID ${r.nodeId}`);

/** Error of one field on its own, for asking the questions one by one. */
export function fieldError(key: string, value: string, sites: string[]): string | undefined {
  const label = `«${LABEL[key]}»`;
  if (/[\r\n]/.test(value)) return `${label}: одной строкой`;
  return parseRequest(`${LABEL[key]}: ${value}`, sites).errors.find((e) => e.startsWith(label) || e.startsWith('не знаю сайт'));
}

/** The template from separate answers. */
export const joinFields = (values: Record<string, string>) => FIELDS.filter(([k]) => values[k]).map(([k, l]) => `${l}: ${values[k]}`).join('\n');

export function describeRequest(r: BonusRequest): string {
  const src = r.source.type === 'deposit' ? `депозит на аккаунт ${r.source.account}` : r.source.type === 'manual' ? `вручную, ${r.source.account ?? 'любой аккаунт пула'}` : r.source.type === 'promocode' ? `промокод ${r.source.code}` : 'акция';
  return [
    `${r.site}: ${titleOf(r)}`,
    r.nodeId && r.name ? `ID ноды: ${r.nodeId}` : undefined,
    `Тип: ${kindLabel(r.kind)}; получение: ${src}`,
    r.spins ? `Спины: ${r.spins}${r.spinValue ? ` по ${r.spinValue}` : ''}, игра ${r.game}` : undefined,
    r.deposit ? `Депозит: ${r.deposit}, бонус ${r.percent}%${r.maxBonus ? `, не больше ${r.maxBonus}` : ''}: должно прийти ${r.amount}` : r.amount ? `Сумма: ${r.amount}` : undefined,
    r.winningsTo ? `Выигрыш: на ${r.winningsTo === 'real' ? 'реальный' : 'бонусный'} счёт` : undefined,
    r.wager ? `Вейджер: x${r.wager}` : 'Без вейджера',
    r.maxWin ? `Макс. выигрыш: ${r.maxWin}` : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}
