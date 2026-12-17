/**
 * Current state of every test across runs: its latest result, how long it has
 * been failing and its recent history. The Defects page is built from this.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { TestResult } from './results';
import { listRuns, RUNS, type RunMeta } from './runner';
import { readTriage, type TriageEntry } from './store';

export interface TestState {
  id: string;
  project: string;
  key: string;
  title: string;
  file: string;
  line: number;
  status: TestResult['status'];
  error?: string;
  attachments: TestResult['attachments'];
  lastRunId: string;
  lastRunAt: string;
  /** When the current run of failures started (first failure in a row). */
  failingSince?: string;
  /** Statuses, newest first. */
  history: { runId: string; at: string; status: TestResult['status'] }[];
  triage?: TriageEntry;
}

const cache = new Map<string, { mtime: number; tests: TestResult[] }>();

function testsOf(run: RunMeta): TestResult[] {
  const f = path.join(RUNS, run.id, 'tests.json');
  if (!fs.existsSync(f)) return [];
  const mtime = fs.statSync(f).mtimeMs;
  const hit = cache.get(run.id);
  if (hit && hit.mtime === mtime) return hit.tests;
  const tests = JSON.parse(fs.readFileSync(f, 'utf8')) as TestResult[];
  cache.set(run.id, { mtime, tests });
  return tests;
}

export function testStates(depth = 60): TestState[] {
  const triage = readTriage();
  const states = new Map<string, TestState>();
  const finished = listRuns().filter((r) => r.summary).slice(0, depth);
  for (const run of finished) {
    for (const t of testsOf(run)) {
      const at = run.startedAt ?? run.createdAt;
      let s = states.get(t.id);
      if (!s) {
        s = {
          id: t.id,
          project: t.project,
          key: t.key,
          title: t.title,
          file: t.file,
          line: t.line,
          status: t.status,
          error: t.error,
          attachments: t.attachments,
          lastRunId: run.id,
          lastRunAt: at,
          history: [],
          triage: triage[t.id],
        };
        states.set(t.id, s);
      }
      if (s.history.length < 20) s.history.push({ runId: run.id, at, status: t.status });
    }
  }
  for (const s of states.values()) {
    if (s.status !== 'failed') continue;
    let since = s.lastRunAt;
    for (const h of s.history) {
      if (h.status === 'skipped') continue;
      if (h.status !== 'failed') break;
      since = h.at;
    }
    s.failingSince = since;
  }
  return [...states.values()];
}
