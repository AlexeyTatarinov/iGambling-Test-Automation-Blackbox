import fs from 'node:fs';
import path from 'node:path';
import { testKey } from '../config/settings';

/** One test of one project in a run, flattened from Playwright's JSON report. */
export interface TestResult {
  /** project + key: identifies the same test across runs. */
  id: string;
  project: string;
  /** "public/web.spec.ts › title" — the key used to switch a test off. */
  key: string;
  file: string;
  line: number;
  title: string;
  /** passed | failed | flaky | skipped */
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  duration: number;
  retries: number;
  error?: string;
  skipReason?: string;
  /** Paths relative to the run folder. */
  attachments: { name: string; contentType: string; path: string }[];
}

export interface RunSummary {
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  total: number;
  duration: number;
}

interface JsonResult {
  status: string;
  duration: number;
  retry: number;
  error?: { message?: string };
  errors?: { message?: string }[];
  attachments: { name: string; contentType: string; path?: string }[];
}
interface JsonSpec {
  title: string;
  file: string;
  line: number;
  tests: { projectName: string; status: string; annotations: { type: string; description?: string }[]; results: JsonResult[] }[];
}
interface JsonSuite {
  title: string;
  file?: string;
  suites?: JsonSuite[];
  specs?: JsonSpec[];
}

const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

function statusOf(s: string): TestResult['status'] {
  if (s === 'expected') return 'passed';
  if (s === 'unexpected') return 'failed';
  if (s === 'flaky') return 'flaky';
  return 'skipped';
}

/** Reads <runDir>/results.json. Attachment paths become relative to runDir. */
export function readResults(runDir: string): { tests: TestResult[]; errors: string[] } {
  const file = path.join(runDir, 'results.json');
  if (!fs.existsSync(file)) return { tests: [], errors: ['Нет results.json: прогон не завершился'] };
  const report = JSON.parse(fs.readFileSync(file, 'utf8')) as { suites: JsonSuite[]; errors?: { message?: string }[] };
  const tests: TestResult[] = [];

  const walk = (suite: JsonSuite, describes: string[], isFile: boolean) => {
    const here = isFile ? [] : [...describes, suite.title];
    for (const spec of suite.specs ?? []) {
      const titles = [...here, spec.title];
      for (const t of spec.tests) {
        const last = t.results.at(-1);
        const msg = last?.error?.message ?? last?.errors?.[0]?.message;
        const key = testKey(spec.file, titles);
        tests.push({
          id: `${t.projectName}|${key}`,
          project: t.projectName,
          key,
          file: spec.file,
          line: spec.line,
          title: titles.join(' › '),
          status: statusOf(t.status),
          duration: t.results.reduce((a, r) => a + r.duration, 0),
          retries: Math.max(0, t.results.length - 1),
          error: msg ? stripAnsi(msg).slice(0, 4000) : undefined,
          skipReason: t.annotations.find((a) => a.type === 'skip')?.description,
          attachments: t.results.flatMap((r) =>
            r.attachments
              .filter((a) => a.path)
              .map((a) => ({
                name: a.name,
                contentType: a.contentType,
                path: path.relative(runDir, a.path!).replace(/\\/g, '/'),
              })),
          ),
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s, here, false);
  };
  for (const s of report.suites) walk(s, [], true);

  return { tests, errors: (report.errors ?? []).map((e) => stripAnsi(e.message ?? '').slice(0, 2000)) };
}

export function summarize(tests: TestResult[]): RunSummary {
  const count = (s: TestResult['status']) => tests.filter((t) => t.status === s).length;
  return {
    passed: count('passed'),
    failed: count('failed'),
    flaky: count('flaky'),
    skipped: count('skipped'),
    total: tests.length,
    duration: tests.reduce((a, t) => a + t.duration, 0),
  };
}

/** First meaningful line of an error, for lists and alerts. */
export function errorHeadline(error?: string): string {
  return (error ?? '').split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 200) ?? '';
}
