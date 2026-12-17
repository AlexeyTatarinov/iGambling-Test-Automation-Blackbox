import { expect, test } from '@playwright/test';
import {
  boundaryDeposits,
  expectedBonus,
  simulateWagering,
  type DepositBonusRule,
} from '../../lib/bonus-math';

const rule: DepositBonusRule = {
  id: 't',
  description: '100% up to 1 000 000 COP, x35 bonus',
  matchPercent: 100,
  maxBonus: { COP: 1_000_000, MXN: 5_000 },
  minDeposit: { COP: 18_000, MXN: 100 },
  wager: { multiplier: 35, base: 'bonus' },
  maxBet: { COP: 20_000 },
  contribution: { slots: 100, live: 10 },
};

test('bonus below minimum, normal, and capped', () => {
  expect(expectedBonus(rule, 17_999, 'COP')).toMatchObject({ eligible: false, bonus: 0 });
  expect(expectedBonus(rule, 18_000, 'COP')).toEqual({ eligible: true, bonus: 18_000, wagerRequirement: 630_000 });
  expect(expectedBonus(rule, 3_000_000, 'COP')).toMatchObject({ bonus: 1_000_000, wagerRequirement: 35_000_000 });
});

test('rounding follows the currency', () => {
  const half = { ...rule, matchPercent: 33 };
  expect(expectedBonus(half, 101, 'MXN').bonus).toBe(33.33);
  expect(expectedBonus(half, 18_001, 'COP').bonus).toBe(5940);
});

test('deposit+bonus wagering base', () => {
  const r = { ...rule, wager: { multiplier: 10, base: 'deposit+bonus' as const } };
  expect(expectedBonus(r, 50_000, 'COP').wagerRequirement).toBe(1_000_000);
});

test('wagering counts contribution and flags bets over the max', () => {
  const s = simulateWagering(
    rule,
    100_000,
    [
      { product: 'slots', amount: 10_000 },
      { product: 'live', amount: 10_000 },
      { product: 'sports', amount: 10_000 },
      { product: 'slots', amount: 25_000 },
    ],
    'COP',
  );
  expect(s).toEqual({ progress: 36_000, remaining: 64_000, completed: false, violations: [3] });
});

test('boundary deposits surround the minimum and the cap', () => {
  expect(boundaryDeposits(rule, 'COP')).toEqual([17_999, 18_000, 18_001, 999_999, 1_000_000, 1_000_001, 2_000_000]);
});
