/**
 * Runs Playwright one run at a time. Each run gets a folder data/runs/<id>
 * (log, results.json, HTML report, screenshots, videos, traces); its metadata
 * and per-test results go to the database. Used by the web UI and by
 * scripts/scheduler.ts.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from '../config/settings';
import { getDb, tx } from './db';
import { notifyAfterRun } from './notify';
import { RUNS, ROOT } from './paths';
import { readResults, summarize, type RunSummary, type TestResult } from './results';
import { readEnvFile } from './store';

export { RUNS };

export interface RunRequest {
  /** Playwright project names, e.g. ["demo-casino-co:public"]. */
  projects: string[];
  /** Test files with lines ("tests/public/web.spec.ts:12") to run only those. */
  targets?: string[];
  grep?: string;
  label: string;
  trigger: 'manual' | 'schedule' | 'github';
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
  errors: string[];
  hasHtml: boolean;
}

/** A test result with its attachments, as the UI shows it. */
export interface StoredResult extends TestResult {
  runId: string;
  attachments: (TestResult['attachments'][number] & { id: number })[];
}

const runDir = (id: string) => path.join(RUNS, id);

function rowToMeta(r: any): RunMeta {
  return {
    id: r.id,
    label: r.label,
    trigger: r.trigger,
    scheduleId: r.schedule_id ?? undefined,
    projects: JSON.parse(r.projects),
    targets: JSON.parse(r.targets),
    grep: r.grep ?? undefined,
    status: r.status,
    createdAt: r.created_at,
    startedAt: r.started_at ?? undefined,
    finishedAt: r.finished_at ?? undefined,
    exitCode: r.exit_code,
    summary:
      r.total == null
        ? undefined
        : { passed: r.passed, failed: r.failed, flaky: r.flaky, skipped: r.skipped, total: r.total, duration: r.duration },
    errors: JSON.parse(r.errors),
    hasHtml: !!r.has_html,
  };
}

function saveMeta(m: RunMeta): void {
  const s = m.summary;
  getDb()
    .prepare(
      `INSERT INTO runs (id,label,trigger,schedule_id,projects,targets,grep,status,created_at,started_at,finished_at,exit_code,
         passed,failed,flaky,skipped,total,duration,errors,has_html)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET status=excluded.status, started_at=excluded.started_at, finished_at=excluded.finished_at,
         exit_code=excluded.exit_code, passed=excluded.passed, failed=excluded.failed, flaky=excluded.flaky, skipped=excluded.skipped,
         total=excluded.total, duration=excluded.duration, errors=excluded.errors, has_html=excluded.has_html`,
    )
    .run(
      m.id, m.label, m.trigger, m.scheduleId ?? null, JSON.stringify(m.projects), JSON.stringify(m.targets ?? []), m.grep ?? null,
      m.status, m.createdAt, m.startedAt ?? null, m.finishedAt ?? null, m.exitCode ?? null, s?.passed ?? null, s?.failed ?? null,
      s?.flaky ?? null, s?.skipped ?? null, s?.total ?? null, s?.duration ?? null, JSON.stringify(m.errors), m.hasHtml ? 1 : 0,
    );
}

export function readMeta(id: string): RunMeta | undefined {
  const r = getDb().prepare('SELECT * FROM runs WHERE id = ?').get(id);
  return r ? rowToMeta(r) : undefined;
}

export function listRuns(limit = 1000): RunMeta[] {
  return getDb().prepare('SELECT * FROM runs ORDER BY created_at DESC LIMIT ?').all(limit).map(rowToMeta);
}

export function rowToResult(r: any, attachments: StoredResult['attachments'] = []): StoredResult {
  return {
    runId: r.run_id,
    id: r.test_id,
    project: r.project,
    key: r.key,
    file: r.file,
    line: r.line,
    title: r.title,
    status: r.status,
    duration: r.duration,
    retries: r.retries,
    error: r.error ?? undefined,
    skipReason: r.skip_reason ?? undefined,
    attachments,
  };
}

export function attachmentsOf(runId: string): Map<string, StoredResult['attachments']> {
  const rows = getDb().prepare('SELECT * FROM attachments WHERE run_id = ? ORDER BY id').all(runId) as any[];
  const out = new Map<string, StoredResult['attachments']>();
  for (const a of rows) {
    if (!out.has(a.test_id)) out.set(a.test_id, []);
    out.get(a.test_id)!.push({ id: a.id, name: a.name, contentType: a.content_type, path: a.path });
  }
  return out;
}

export function readRunTests(id: string): StoredResult[] {
  const atts = attachmentsOf(id);
  return getDb()
    .prepare('SELECT * FROM results WHERE run_id = ? ORDER BY file, line, project')
    .all(id)
    .map((r: any) => rowToResult(r, atts.get(r.test_id) ?? []));
}

export function readLog(id: string, from: number): { text: string; next: number } {
  const f = path.join(runDir(id), 'log.txt');
  if (!/^[\w-]+$/.test(id) || !fs.existsSync(f)) return { text: '', next: from };
  const buf = fs.readFileSync(f);
  return { text: buf.subarray(from).toString('utf8'), next: buf.length };
}

export function deleteRun(id: string): void {
  getDb().prepare('DELETE FROM runs WHERE id = ?').run(id);
  fs.rmSync(runDir(id), { recursive: true, force: true });
}

export function runPath(id: string): string {
  return runDir(id);
}

class RunManager {
  private queue: RunMeta[] = [];
  private current?: { meta: RunMeta; child: ChildProcess; stopped: boolean };

  constructor() {
    // Runs cut off by a restart of the server.
    getDb()
      .prepare(
        `UPDATE runs SET status='error', errors=json_insert(errors,'$[#]','The server restarted during the run')
         WHERE status IN ('running','queued')`,
      )
      .run();
  }

  get active(): RunMeta | undefined {
    return this.current?.meta;
  }

  get queued(): RunMeta[] {
    return [...this.queue];
  }

  enqueue(req: RunRequest): RunMeta {
    if (!req.projects.length) throw new Error('No test projects selected');
    // A scheduled run that is already waiting is not queued twice.
    const waiting = req.scheduleId && this.queue.find((q) => q.scheduleId === req.scheduleId);
    if (waiting) return waiting;
    const now = new Date();
    const id = `${now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}-${Math.random().toString(36).slice(2, 6)}`;
    const meta: RunMeta = { ...req, targets: req.targets ?? [], id, status: 'queued', createdAt: now.toISOString(), errors: [], hasHtml: false };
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
      meta.errors.push((e as Error).message);
      saveMeta(meta);
    }
    try {
      if (!stopped) await notifyAfterRun(meta);
    } catch (e) {
      fs.appendFileSync(path.join(dir, 'log.txt'), `\nAlert not sent: ${(e as Error).message}\n`);
    }
    pruneRuns();
    void this.next();
  }

  private finish(meta: RunMeta, exitCode: number | null, stopped: boolean): void {
    const dir = runDir(meta.id);
    const { tests, errors } = readResults(dir);
    meta.exitCode = exitCode;
    meta.finishedAt = new Date().toISOString();
    meta.errors.push(...errors);
    if (!tests.length && !stopped) {
      // Playwright stopped before running anything: the reason is at the end of the log.
      const tail = fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').trim().split('\n').slice(-8).join('\n');
      if (tail) meta.errors.push(tail);
    }
    meta.hasHtml = fs.existsSync(path.join(dir, 'html', 'index.html'));
    storeRun(meta, tests, stopped);
  }
}

/** Sets the outcome of a finished run and saves it with its per-test results. */
export function storeRun(meta: RunMeta, tests: TestResult[], stopped: boolean): void {
  meta.summary = summarize(tests);
  if (stopped) meta.status = 'stopped';
  else if (!tests.length && meta.exitCode !== 0) meta.status = 'error';
  else meta.status = meta.summary.failed ? 'failed' : 'passed';

  const db = getDb();
  const insResult = db.prepare(`INSERT OR REPLACE INTO results
    (run_id,test_id,project,site,kind,key,file,line,title,status,duration,retries,error,skip_reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insAtt = db.prepare('INSERT INTO attachments (run_id,test_id,name,content_type,path) VALUES (?,?,?,?,?)');
  tx(() => {
    saveMeta(meta);
    for (const t of tests) {
      const [site, kind] = t.project.includes(':') ? t.project.split(':') : [null, t.project];
      insResult.run(meta.id, t.id, t.project, site, kind, t.key, t.file, t.line, t.title, t.status, t.duration, t.retries, t.error ?? null, t.skipReason ?? null);
      for (const a of t.attachments) insAtt.run(meta.id, t.id, a.name, a.contentType, a.path);
    }
  });
}

/** Keeps the newest settings.keepRuns runs, with their files. */
export function pruneRuns(): void {
  const keep = loadSettings().keepRuns;
  const old = getDb()
    .prepare(`SELECT id FROM runs WHERE status NOT IN ('running','queued') ORDER BY created_at DESC LIMIT -1 OFFSET ?`)
    .all(keep) as { id: string }[];
  for (const r of old) deleteRun(r.id);
}

let manager: RunManager | undefined;
/** Created on first use, so importing this module does not open the database. */
export function runs(): RunManager {
  return (manager ??= new RunManager());
}
