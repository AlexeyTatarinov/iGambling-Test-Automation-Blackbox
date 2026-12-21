/** Pool of test accounts and the queue of checks. */
import { getDb, tx } from '../db';
import { needsBets } from './request';
import type { BonusRequest, CheckReport } from './types';

export type AccountStatus = 'free' | 'busy' | 'cleanup' | 'review' | 'out';
export interface Account {
  id: string;
  site: string;
  status: AccountStatus;
  hasRealMoney: boolean;
  until?: string;
  note: string;
}

/** Where a check came from, to answer there. */
export interface Origin {
  chat: number;
  thread?: number;
  user: number;
  message?: number;
}

export interface Check {
  id: number;
  site: string;
  account?: string;
  status: 'draft' | 'queued' | 'running' | 'done';
  request: BonusRequest;
  report?: CheckReport;
  origin?: Origin;
}

/**
 * Which account a request goes to, decided before the bonus is taken.
 * - Wagering needs an account without real money: the platform bets real money first.
 * - Everything else prefers an account that already has some, so real winnings
 *   pile up on one account instead of spoiling the whole pool.
 * undefined = nothing suitable now, keep waiting.
 */
export function chooseAccount(req: BonusRequest, accounts: Account[]): Account | undefined {
  const pool = accounts.filter((a) => a.site === req.site && a.status !== 'out');
  const free = pool.filter((a) => a.status === 'free');
  if (req.source.type === 'manual' && req.source.account) {
    const id = req.source.account;
    return free.find((a) => a.id === id);
  }
  const clean = free.find((a) => !a.hasRealMoney);
  const dirty = free.find((a) => a.hasRealMoney);
  if (!needsBets(req)) return dirty ?? clean;
  if (clean) return clean;
  // A clean account that is only busy is worth the wait; with none at all, check what can be checked.
  return pool.some((a) => !a.hasRealMoney) ? undefined : dirty;
}

const toAccount = (r: any): Account => ({ id: r.id, site: r.site, status: r.status, hasRealMoney: !!r.has_real_money, until: r.until ?? undefined, note: r.note });
const toCheck = (r: any): Check => ({
  id: r.id,
  site: r.site,
  account: r.account ?? undefined,
  status: r.status,
  request: JSON.parse(r.request),
  report: r.report ? JSON.parse(r.report) : undefined,
  origin: r.origin ? JSON.parse(r.origin) : undefined,
});
const now = () => new Date().toISOString();

export function listAccounts(site?: string): Account[] {
  const all = getDb().prepare('SELECT * FROM bonus_accounts ORDER BY site, id').all().map(toAccount);
  return site ? all.filter((a) => a.site === site) : all;
}

export const getAccount = (id: string) => listAccounts().find((a) => a.id === id);

export function addAccount(id: string, site: string): void {
  if (!/^[\w-]{2,40}$/.test(id)) throw new Error('Account id: 2–40 letters, digits, - or _');
  getDb().prepare('INSERT INTO bonus_accounts (id,site,updated_at) VALUES (?,?,?)').run(id, site, now());
}

export function updateAccount(id: string, patch: Partial<Omit<Account, 'id' | 'site'>>): void {
  const a = getAccount(id);
  if (!a) throw new Error(`Unknown account "${id}"`);
  const n = { ...a, ...patch };
  getDb()
    .prepare('UPDATE bonus_accounts SET status=?, has_real_money=?, until=?, note=?, updated_at=? WHERE id=?')
    .run(n.status, n.hasRealMoney ? 1 : 0, n.until ?? null, n.note, now(), id);
}

export function createCheck(request: BonusRequest, status: 'draft' | 'queued', origin?: Origin): Check {
  const r = getDb()
    .prepare('INSERT INTO bonus_checks (site,status,request,origin,created_at) VALUES (?,?,?,?,?)')
    .run(request.site, status, JSON.stringify(request), origin ? JSON.stringify(origin) : null, now());
  return getCheck(Number(r.lastInsertRowid))!;
}

export function getCheck(id: number): Check | undefined {
  const r = getDb().prepare('SELECT * FROM bonus_checks WHERE id = ?').get(id);
  return r ? toCheck(r) : undefined;
}

export function listChecks(status: Check['status']): Check[] {
  return getDb().prepare('SELECT * FROM bonus_checks WHERE status = ? ORDER BY id').all(status).map(toCheck);
}

/** Draft → queued once; a second press of the button changes nothing. */
export function enqueue(id: number): boolean {
  return Number(getDb().prepare(`UPDATE bonus_checks SET status='queued' WHERE id=? AND status='draft'`).run(id).changes) === 1;
}

export function setOrigin(id: number, origin: Origin): void {
  getDb().prepare('UPDATE bonus_checks SET origin=? WHERE id=?').run(JSON.stringify(origin), id);
}

/** Takes the oldest check that has a suitable account and marks both busy. */
export function takeNext(): { check: Check; account: Account } | undefined {
  return tx(() => {
    const accounts = listAccounts();
    for (const check of listChecks('queued')) {
      const account = chooseAccount(check.request, accounts);
      if (!account) continue;
      getDb().prepare(`UPDATE bonus_checks SET status='running', account=?, started_at=? WHERE id=?`).run(account.id, now(), check.id);
      updateAccount(account.id, { status: 'busy', note: `проверка ${check.id}` });
      return { check: getCheck(check.id)!, account: getAccount(account.id)! };
    }
    return undefined;
  });
}

/** A check started from the terminal: past the queue, on the given account. */
export function startNow(request: BonusRequest, account: string): Check {
  return tx(() => {
    const { id } = createCheck(request, 'queued');
    getDb().prepare(`UPDATE bonus_checks SET status='running', account=?, started_at=? WHERE id=?`).run(account, now(), id);
    updateAccount(account, { status: 'busy', note: `проверка ${id}` });
    return getCheck(id)!;
  });
}

export function finishCheck(id: number, report: CheckReport): void {
  getDb().prepare(`UPDATE bonus_checks SET status='done', verdict=?, report=?, finished_at=? WHERE id=?`).run(report.verdict, JSON.stringify(report), now(), id);
}

export const seenInstances = (account: string): Set<string> =>
  new Set((getDb().prepare('SELECT instance_id FROM bonus_seen WHERE account = ?').all(account) as any[]).map((r) => r.instance_id));

export function markSeen(account: string, instanceId: string, checkId: number): void {
  getDb().prepare('INSERT OR IGNORE INTO bonus_seen (account,instance_id,check_id) VALUES (?,?,?)').run(account, instanceId, checkId);
}

/** After a crash or restart: running checks end as "not verified", their accounts wait for a clean-up. */
export function recoverAfterRestart(): Check[] {
  const lost = listChecks('running');
  for (const c of lost) {
    finishCheck(c.id, { verdict: 'not-verified', reason: 'программа перезапустилась во время проверки', findings: [], shots: [], cleanup: 'failed', seconds: 0 });
  }
  for (const a of listAccounts()) if (a.status === 'busy') updateAccount(a.id, { status: 'cleanup', note: 'после перезапуска' });
  return lost;
}
