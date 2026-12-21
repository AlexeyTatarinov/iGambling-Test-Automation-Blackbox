import { expect, test } from '@playwright/test';
import { findValue } from '../../lib/bonus/recording';
import { Wizard } from '../../lib/bonus/wizard';

const wizard = (sites = ['a', 'b']) => new Wizard({ sites, accounts: (s) => [`${s}-1`], games: () => ['sweet-demo'] });
/** Answers question after question, checking that the expected one is asked. */
function talk(w: Wizard, dialogue: [key: string, answer: string][]): void {
  for (const [key, answer] of dialogue) {
    expect(w.question()?.key).toBe(key);
    expect(w.answer(answer), `${key}: ${answer}`).toBeUndefined();
  }
}

const SPINS: [string, string][] = [
  ['kind', 'Фриспины'], ['site', 'a'], ['nodeId', '4242'], ['name', 'Giros'], ['how', 'Выдан вручную'], ['account', 'a-1'],
  ['game', 'sweet-demo'], ['spins', '10'], ['spinValue', '500'], ['wager', '35'], ['maxWin', 'Нет'],
];

test('free spins: asks what is needed and builds the request', () => {
  const w = wizard();
  talk(w, SPINS);
  expect(w.question()).toBeUndefined();
  expect(w.result()).toMatchObject({
    errors: [],
    request: { site: 'a', nodeId: '4242', name: 'Giros', kind: 'freespins', source: { type: 'manual', account: 'a-1' }, spins: 10, spinValue: 500, wager: 35, winningsTo: 'bonus' },
  });
});

test('other types ask other questions; one site is not asked about', () => {
  const w = wizard(['a']);
  talk(w, [['kind', 'Бонус к депозиту'], ['nodeId', '7'], ['name', 'Пропустить'], ['how', 'Промокод'], ['code', 'ABC'], ['amount', '10.000'], ['wager', '20']]);
  expect(w.result().request).toMatchObject({ kind: 'money', amount: 10000, wager: 20, source: { type: 'promocode', code: 'ABC' } });
  const coins = wizard(['a']);
  talk(coins, [['kind', 'Коины'], ['nodeId', '7'], ['name', 'Monedas'], ['how', 'Акция на сайте'], ['amount', '50']]);
  expect(coins.result().request).toMatchObject({ kind: 'coins', wager: 0, source: { type: 'promotion' } });
  const freebet = wizard(['a']);
  talk(freebet, [['kind', 'Фрибет'], ['nodeId', '7'], ['name', 'Apuesta'], ['how', 'Выдан вручную'], ['account', 'На все аккаунты'], ['amount', '50'], ['wager', 'Без вейджера']]);
  expect(freebet.result().request).toMatchObject({ kind: 'freebet', source: { type: 'manual' } });
});

test('a wrong answer is explained and asked again', () => {
  const w = wizard();
  expect(w.answer('что-то')).toContain('кнопкой');
  talk(w, SPINS.slice(0, 2));
  expect(w.answer('id с пробелами')).toBeTruthy();
  expect(w.question()?.key).toBe('nodeId');
  talk(w, SPINS.slice(2, 7));
  expect(w.answer('много')).toContain('число');
  expect(w.answer('2.5')).toContain('целое');
});

test('correcting an answer asks only what follows from it', () => {
  const w = wizard();
  talk(w, SPINS);
  w.reopen('wager');
  talk(w, [['wager', 'Без вейджера'], ['winningsTo', 'Реальный']]);
  expect(w.result().request).toMatchObject({ wager: 0, winningsTo: 'real', spins: 10 });
  w.reopen('site');
  talk(w, [['site', 'b'], ['account', 'b-1'], ['game', 'Other Game']]);
  expect(w.result().request).toMatchObject({ site: 'b', source: { account: 'b-1' }, game: 'Other Game' });
});

test('finds the node ID in recorded data', () => {
  expect(findValue({ data: [{ promo: { nodeId: 4242 } }, { promo: { nodeId: 1 } }] }, '4242')).toEqual(['data[].promo.nodeId']);
});
