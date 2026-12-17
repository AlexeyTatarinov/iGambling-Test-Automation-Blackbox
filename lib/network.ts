import type { Page, Response } from '@playwright/test';
import type { Site } from '../config/sites';

export interface Captured {
  url: string;
  status: number;
  body: unknown;
  at: number;
}

/**
 * Records the JSON the frontend itself receives from the platform. The platform's
 * endpoints need an API key that only the frontend adds, so we read its traffic
 * instead of calling them.
 */
export class ApiRecorder {
  readonly captured: Captured[] = [];

  constructor(page: Page, private readonly filter: RegExp = /\/(apg|mtapi|content)\//) {
    page.on('response', (res) => void this.onResponse(res));
  }

  private async onResponse(res: Response): Promise<void> {
    const url = res.url();
    if (!this.filter.test(url)) return;
    if (!(res.headers()['content-type'] ?? '').includes('json')) return;
    try {
      this.captured.push({ url, status: res.status(), body: await res.json(), at: Date.now() });
    } catch {
      // Body gone (navigation, aborted request, empty 204): nothing to record.
    }
  }

  all(pattern: RegExp): Captured[] {
    return this.captured.filter((c) => pattern.test(c.url));
  }

  /** Latest successful response matching pattern and received at or after `since`. */
  async waitFor<T>(pattern: RegExp, { timeout = 25_000, since = 0 } = {}): Promise<T> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const hit = this.captured.filter((c) => pattern.test(c.url) && c.status < 400 && c.at >= since).at(-1);
      if (hit) return hit.body as T;
      if (Date.now() > deadline) {
        const failed = this.all(pattern).map((c) => `${c.status} ${c.url}`);
        throw new Error(
          `No successful JSON response for ${pattern} within ${timeout} ms` +
            (failed.length ? `; got: ${failed.join(', ')}` : ''),
        );
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

export interface PageProblem {
  kind: 'console-error' | 'page-error' | 'request-failed' | 'http-error';
  text: string;
  url?: string;
}

/** Console errors, uncaught exceptions and failed requests to the site's own host. */
export class ProblemCollector {
  readonly items: PageProblem[] = [];
  private readonly host: string;

  constructor(page: Page, private readonly site: Site) {
    this.host = new URL(site.baseUrl).hostname;
    page.on('console', (m) => {
      if (m.type() === 'error') this.add({ kind: 'console-error', text: m.text(), url: m.location().url });
    });
    page.on('pageerror', (e) => this.add({ kind: 'page-error', text: e.message }));
    page.on('requestfailed', (r) => {
      const err = r.failure()?.errorText ?? '';
      // Aborts happen on every navigation; real failures show up as http-error or other codes.
      if (/ERR_ABORTED|NS_BINDING_ABORTED/.test(err)) return;
      if (this.isOwn(r.url())) this.add({ kind: 'request-failed', text: err, url: r.url() });
    });
    page.on('response', (r) => {
      if (r.status() >= 400 && this.isOwn(r.url())) this.add({ kind: 'http-error', text: String(r.status()), url: r.url() });
    });
  }

  private isOwn(url: string): boolean {
    try {
      const h = new URL(url).hostname;
      return h === this.host || h.endsWith(`.${this.host}`);
    } catch {
      return false;
    }
  }

  private add(p: PageProblem): void {
    const line = `${p.kind} ${p.url ?? ''} ${p.text}`;
    if (this.site.ignoredProblems.some((rx) => rx.test(line))) return;
    if (this.items.some((i) => i.kind === p.kind && i.url === p.url && i.text === p.text)) return;
    this.items.push(p);
  }

  of(...kinds: PageProblem['kind'][]): PageProblem[] {
    return this.items.filter((i) => kinds.includes(i.kind));
  }
}
