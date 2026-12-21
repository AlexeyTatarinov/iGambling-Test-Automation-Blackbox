/** Works through the queue, one browser at a time, and looks after the accounts in between. */
import { getCheck, listAccounts, listChecks, takeNext, updateAccount, type Account, type Check } from './pool';
import { needsBets } from './request';
import { executeCheck, refreshAccount, type RunOptions } from './runner';
import type { CheckReport } from './types';

const MINUTE = 60_000;
const CLEANUP_EVERY = 12 * MINUTE;
const CLEANUP_TRIES = 3;
const MONEY_EVERY = 4 * 60 * MINUTE;
const MONEY_WHEN_WAITING = 15 * MINUTE;

export interface WorkerEvents {
  started?(check: Check): void;
  stage?(check: Check, stage: string): void;
  finished?(check: Check, report: CheckReport): void;
  /** Something the owner should know about an account. */
  account?(text: string): void;
}

export class Worker {
  private stopped = false;
  private current?: { id: number; abort: AbortController };
  private readonly lastTry = new Map<string, { at: number; n: number }>();
  private wake?: () => void;

  constructor(private readonly events: WorkerEvents = {}, private readonly run: RunOptions = {}) {}

  /** A new check in the queue: do not wait for the next look. */
  poke(): void {
    this.wake?.();
  }

  /** Stops the running check; its clean-up still happens. */
  cancel(id: number): boolean {
    if (this.current?.id !== id) return false;
    this.current.abort.abort();
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.current?.abort.abort();
    this.poke();
  }

  async loop(): Promise<void> {
    while (!this.stopped) {
      if ((await this.step()) || this.stopped) continue;
      await new Promise<void>((r) => {
        const t = setTimeout(r, 5000);
        this.wake = () => (clearTimeout(t), r());
      });
    }
  }

  /** One piece of work; false when there is nothing to do. */
  async step(): Promise<boolean> {
    const next = takeNext();
    if (next) {
      const abort = new AbortController();
      this.current = { id: next.check.id, abort };
      this.events.started?.(next.check);
      try {
        const report = await executeCheck(next.check, next.account, { ...this.run, signal: abort.signal, onStage: (s) => this.events.stage?.(next.check, s) });
        this.events.finished?.(getCheck(next.check.id)!, report);
      } finally {
        this.current = undefined;
      }
      return true;
    }
    return this.housekeeping();
  }

  private due(a: Account, every: number, tries = Infinity): boolean {
    const last = this.lastTry.get(a.id) ?? { at: 0, n: 0 };
    if (Date.now() - last.at < every || last.n >= tries) return false;
    this.lastTry.set(a.id, { at: Date.now(), n: last.n + 1 });
    return true;
  }

  private async housekeeping(): Promise<boolean> {
    const accounts = listAccounts();
    for (const a of accounts) {
      if (a.status === 'review' && a.until && new Date(a.until) < new Date()) {
        updateAccount(a.id, { status: 'cleanup', until: undefined, note: 'срок разбора вышел' });
        this.lastTry.delete(a.id);
        return true;
      }
      if (a.status === 'cleanup' && this.due(a, CLEANUP_EVERY, CLEANUP_TRIES)) {
        const r = await refreshAccount(a.id, true, this.run);
        if (r.ok) this.lastTry.delete(a.id);
        else if (this.lastTry.get(a.id)!.n >= CLEANUP_TRIES) this.events.account?.(`Аккаунт ${a.id}: ${r.message}. Отмените бонус вручную и напишите /release ${a.id}`);
        return true;
      }
    }
    // Has the owner cleared the real money? Asked sooner when a check waits for a clean account.
    const waiting = new Set(listChecks('queued').filter((c) => needsBets(c.request)).map((c) => c.site));
    for (const a of accounts) {
      if (a.status === 'free' && a.hasRealMoney && this.due(a, waiting.has(a.site) ? MONEY_WHEN_WAITING : MONEY_EVERY)) {
        await refreshAccount(a.id, false, this.run);
        return true;
      }
    }
    return false;
  }

  /** Forget the failed tries after a person has fixed the account. */
  forget(account: string): void {
    this.lastTry.delete(account);
  }
}
