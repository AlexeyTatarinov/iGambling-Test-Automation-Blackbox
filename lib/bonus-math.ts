import { CURRENCY_DECIMALS, roundMoney } from './money';

/**
 * Terms of one deposit bonus, written down from the T&C. This is the oracle:
 * what the site shows and credits is compared with what these rules say.
 */
export interface DepositBonusRule {
  id: string;
  description: string;
  /** 100 = deposit matched 100%. */
  matchPercent: number;
  maxBonus: Record<string, number>;
  minDeposit: Record<string, number>;
  wager: { multiplier: number; base: 'bonus' | 'deposit+bonus' };
  /** Largest bet allowed while the bonus is active. */
  maxBet?: Record<string, number>;
  /** Share of each bet that counts towards wagering, by product: slots 100, live 10, ... Missing = 0. */
  contribution: Record<string, number>;
  expiresInHours?: number;
}

export interface BonusExpectation {
  eligible: boolean;
  bonus: number;
  wagerRequirement: number;
  reason?: string;
}

function need(map: Record<string, number>, currency: string, what: string): number {
  const v = map[currency];
  if (v === undefined) throw new Error(`Rule has no ${what} for ${currency}`);
  return v;
}

export function expectedBonus(rule: DepositBonusRule, deposit: number, currency: string): BonusExpectation {
  const min = need(rule.minDeposit, currency, 'minDeposit');
  if (deposit < min) {
    return { eligible: false, bonus: 0, wagerRequirement: 0, reason: `deposit ${deposit} < minimum ${min}` };
  }
  const cap = need(rule.maxBonus, currency, 'maxBonus');
  const bonus = roundMoney(Math.min((deposit * rule.matchPercent) / 100, cap), currency);
  const base = rule.wager.base === 'bonus' ? bonus : deposit + bonus;
  return { eligible: true, bonus, wagerRequirement: roundMoney(base * rule.wager.multiplier, currency) };
}

export function wagerContribution(rule: DepositBonusRule, product: string, bet: number): number {
  return (bet * (rule.contribution[product] ?? 0)) / 100;
}

export function isBetAllowed(rule: DepositBonusRule, bet: number, currency: string): boolean {
  const max = rule.maxBet?.[currency];
  return max === undefined || bet <= max;
}

export interface WageringState {
  progress: number;
  remaining: number;
  completed: boolean;
  /** Indexes of bets above maxBet. */
  violations: number[];
}

/** Wagering progress after a series of bets, as the platform should count it. */
export function simulateWagering(
  rule: DepositBonusRule,
  requirement: number,
  bets: { product: string; amount: number }[],
  currency: string,
): WageringState {
  let progress = 0;
  const violations: number[] = [];
  bets.forEach((b, i) => {
    if (!isBetAllowed(rule, b.amount, currency)) violations.push(i);
    progress += wagerContribution(rule, b.product, b.amount);
  });
  progress = roundMoney(progress, currency);
  return {
    progress,
    remaining: Math.max(0, roundMoney(requirement - progress, currency)),
    completed: progress >= requirement,
    violations,
  };
}

/**
 * Deposits worth testing for a rule: around the minimum and around the
 * deposit at which the bonus reaches its cap.
 */
export function boundaryDeposits(rule: DepositBonusRule, currency: string): number[] {
  const unit = 10 ** -(CURRENCY_DECIMALS[currency] ?? 2);
  const min = need(rule.minDeposit, currency, 'minDeposit');
  const capDeposit = (need(rule.maxBonus, currency, 'maxBonus') * 100) / rule.matchPercent;
  const points = [min - unit, min, min + unit, capDeposit - unit, capDeposit, capDeposit + unit, capDeposit * 2];
  return [...new Set(points.map((p) => roundMoney(p, currency)))].filter((p) => p > 0).sort((a, b) => a - b);
}
