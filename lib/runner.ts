/**
 * Runs Playwright one run at a time, keeps every run in data/runs/<id>
 * (log, results, HTML report, screenshots) and sends alerts after each run.
 * Used by the web UI and by scripts/scheduler.ts.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from '../config/settings';
import { notifyAfterRun } from './notify';
import { readResults, summarize, type RunSummary, type TestResult } from './results';
import { DATA, readEnvFile, ROOT } from './store';

export const RUNS = path.join(DATA, 'runs');

export interface RunRequest {
  /** Playwright project names, e.g. ["demo-casino-co:public"]. */
  projects: string[];
  /** Test files with lines ("tests/public/web.spec.ts:12") to run only those. */
  targets?: string[];
  grep?: string;
  label: string;
  trigger: 'manual' | 'schedule';
  scheduleId?: string;
}

export interface RunMeta extends RunRequest {
  id: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'stopped';
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number | null;
  summary?: RunSummary;
  /** Failures as ids, so lists need not read the whole result. */
  failedIds?: string[];
  errors?: string[];
  hasHtml?: boolean;
}

const runDir = (id: string) => path.join(RUNS, id);
const metaFile = (id: string) => path.join(runDir(id), 'meta.json');

function saveMeta(meta: RunMeta): void {
  fs.mkdirSync(runDir(meta.id), { recursive: true });
  fs.writeFileSync(metaFile(meta.id), JSON.stringify(meta, null, 2));
}

export function readMeta(id: string): RunMeta | undefined {
  if (!/^[\w-]+$/.test(id) || !fs.existsSync(metaFile(id))) return undefined;
  return JSON.parse(fs.readFileSync(metaFile(id), 'utf8'));
}

export function listRuns(): RunMeta[] {
  if (!fs.existsSync(RUNS)) return [];
  return fs
    .readdirSync(RUNS)
    .map((id) => readMeta(id))
    .filter((m): m is RunMeta => !!m)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function readRunTests(id: string): TestResult[] {
  const f = path.join(runDir(id), 'tests.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
}

export function readLog(id: string, from: number): { text: string; next: number } {
  const f = path.join(runDir(id), 'log.txt');
  if (!fs.existsSync(f)) return { text: '', next: from };
  const buf = fs.readFileSync(f);
  return { text: buf.subarray(from).toString('utf8'), next: buf.length };
}

export function runPath(id: string): string {
  return runDir(id);
}

class RunManager {
  private queue: RunMeta[] = [];
  private current?: { meta: RunMeta; child: ChildProcess; stopped: boolean };

  constructor() {
    // Runs cut off by a restart of the server.
    for (const m of listRuns()) {
      if (m.status === 'running' || m.status === 'queued') {
        m.status = 'error';
        m.errors = [...(m.errors ?? []), 'Сервер перезапустился во время прогона'];
        saveMeta(m);
      }
    }
  }

  get active(): RunMeta | undefined {
    return this.current?.meta;
  }

  get queued(): RunMeta[] {
    return [...this.queue];
  }

  enqueue(req: RunRequest): RunMeta {
    if (!req.projects.length) throw new Error('Не выбрано ни одного набора тестов');
    // A scheduled run that is already waiting is not queued twice.
    if (req.scheduleId && this.queue.some((q) => q.scheduleId === req.scheduleId)) {
      return this.queue.find((q) => q.scheduleId === req.scheduleId)!;
    }
    const now = new Date();
    const id = `${now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}-${Math.random().toString(36).slice(2, 6)}`;
    const meta: RunMeta = { ...req, id, status: 'queued', createdAt: now.toISOString() };
    saveMeta(meta);
    this.queue.push(meta);
    void this.next();
    return meta;
  }

  stop(id: string): boolean {
    const q = this.queue.findIndex((m) => m.id === id);
    if (q >= 0) {
      const [meta] = this.queue.splice(q, 1);
      meta.status = 'stopped';
      meta.finishedAt = new Date().toISOString();
      saveMeta(meta);
      return true;
    }
    if (this.current?.meta.id !== id) return false;
    this.current.stopped = true;
    const pid = this.current.child.pid;
    if (pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F']);
      else {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          this.current.child.kill('SIGTERM');
        }
      }
    }
    return true;
  }

  private async next(): Promise<void> {
    if (this.current) return;
    const meta = this.queue.shift();
    if (!meta) return;

    const dir = runDir(meta.id);
    fs.mkdirSync(dir, { recursive: true });
    const log = fs.openSync(path.join(dir, 'log.txt'), 'a');
    const args = [
      path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test',
      // --project=<name>: the spaced form would also take the file arguments as project names.
      ...meta.projects.map((p) => `--project=${p}`),
      ...(meta.grep ? ['--grep', meta.grep] : []),
      ...(meta.targets ?? []),
    ];
    // .env is read again for every run, so keys changed in the UI apply without a restart.
    const env = { ...process.env, ...readEnvFile(), RUN_DIR: dir, FORCE_COLOR: '0' };
    fs.writeSync(log, `$ playwright ${args.slice(1).join(' ')}\n\n`);

    meta.status = 'running';
    meta.startedAt = new Date().toISOString();
    saveMeta(meta);

    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      env,
      stdio: ['ignore', log, log],
      detached: process.platform !== 'win32',
    });
    this.current = { meta, child, stopped: false };

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on('error', (e) => {
        fs.writeSync(log, `\n${e.message}\n`);
        resolve(-1);
      });
      child.on('exit', (code) => resolve(code));
    });
    fs.closeSync(log);
    const stopped = this.current.stopped;
    this.current = undefined;

    try {
      this.finish(meta, exitCode, stopped);
    } catch (e) {
      meta.status = 'error';
      meta.errors = [...(meta.errors ?? []), (e as Error).message];
      saveMeta(meta);
    }
    try {
      if (!stopped) await notifyAfterRun(meta, readRunTests(meta.id), listRuns());
    } catch (e) {
      fs.appendFileSync(path.join(dir, 'log.txt'), `\nУведомление не отправлено: ${(e as Error).message}\n`);
    }
    this.prune();
    void this.next();
  }

  private finish(meta: RunMeta, exitCode: number | null, stopped: boolean): void {
    const dir = runDir(meta.id);
    const { tests, errors } = readResults(dir);
    fs.writeFileSync(path.join(dir, 'tests.json'), JSON.stringify(tests));
    meta.exitCode = exitCode;
    meta.finishedAt = new Date().toISOString();
    meta.summary = summarize(tests);
    meta.failedIds = tests.filter((t) => t.status === 'failed').map((t) => t.id);
    meta.errors = [...(meta.errors ?? []), ...errors];
    if (!tests.length && !stopped) {
      // Playwright stopped before running anything: the reason is at the end of the log.
      const tail = fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').trim().split('\n').slice(-8).join('\n');
      if (tail) meta.errors.push(tail);
    }
    meta.hasHtml = fs.existsSync(path.join(dir, 'html', 'index.html'));
    if (stopped) meta.status = 'stopped';
    else if (!tests.length && exitCode !== 0) meta.status = 'error';
    else meta.status = meta.summary.failed ? 'failed' : 'passed';
    saveMeta(meta);
  }

  /** Keeps the newest settings.keepRuns runs. */
  private prune(): void {
    const keep = loadSettings().keepRuns;
    for (const old of listRuns().slice(keep)) {
      if (old.status === 'running' || old.status === 'queued') continue;
      fs.rmSync(runDir(old.id), { recursive: true, force: true });
    }
  }
}

export const runs = new RunManager();
