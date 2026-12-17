export const BALANCE_URL = /\/apg\/v0\/wallet\/v1\/account\/balance/;

export interface ProductBalance {
  amount: number;
  available: number;
  innerBalances?: Record<string, { amount: number }>;
}

export interface CurrencyBalance {
  available: number;
  bonusCasino: number;
  bonusSports: number;
  bonusTotal: number;
  pendingBet: number;
  pendingWithdrawal: number;
  total: number;
  productBalances: Record<string, ProductBalance>;
}

/** Response of GET /apg/v0/wallet/v1/account/balance: one entry per currency. */
export type WalletResponse = Record<string, CurrencyBalance>;

const EPS = 0.005;

/** Internal consistency of the wallet response; each string is one problem. */
export function walletInvariants(w: WalletResponse): string[] {
  const issues: string[] = [];
  for (const [cur, b] of Object.entries(w)) {
    const scalars: [string, number][] = [
      ['available', b.available],
      ['bonusCasino', b.bonusCasino],
      ['bonusSports', b.bonusSports],
      ['bonusTotal', b.bonusTotal],
      ['pendingBet', b.pendingBet],
      ['pendingWithdrawal', b.pendingWithdrawal],
      ['total', b.total],
    ];
    for (const [name, v] of scalars) {
      if (typeof v !== 'number' || Number.isNaN(v)) issues.push(`${cur}.${name} is not a number: ${v}`);
      else if (v < 0) issues.push(`${cur}.${name} is negative: ${v}`);
    }
    if (Math.abs(b.bonusTotal - (b.bonusCasino + b.bonusSports)) > EPS) {
      issues.push(`${cur}.bonusTotal ${b.bonusTotal} != bonusCasino ${b.bonusCasino} + bonusSports ${b.bonusSports}`);
    }
    for (const [product, p] of Object.entries(b.productBalances ?? {})) {
      for (const [name, v] of [['amount', p.amount], ['available', p.available]] as const) {
        if (typeof v !== 'number' || Number.isNaN(v)) issues.push(`${cur}.${product}.${name} is not a number: ${v}`);
        else if (v < 0) issues.push(`${cur}.${product}.${name} is negative: ${v}`);
      }
    }
  }
  return issues;
}
