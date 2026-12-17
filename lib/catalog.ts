/** The list of tests as Playwright sees it, for the Tests page of the UI. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { testKey } from '../config/settings';
import { readEnvFile, ROOT } from './store';

export interface CatalogTest {
  key: string;
  file: string;
  line: number;
  title: string;
  /** Project names that contain this test. */
  projects: string[];
  /** public | auth | setup | unit */
  kind: string;
}

interface ListSuite {
  title: string;
  suites?: ListSuite[];
  specs?: { title: string; file: string; line: number; tests: { projectName: string }[] }[];
}

let cache: Promise<{ tests: CatalogTest[]; error?: string; at: string }> | undefined;

export function invalidateCatalog(): void {
  cache = undefined;
}

export function getCatalog() {
  cache ??= load();
  return cache;
}

async function load() {
  const at = new Date().toISOString();
  const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--list', '--reporter=json'],
      { cwd: ROOT, env: { ...process.env, ...readEnvFile(), RUN_DIR: '', FORCE_COLOR: '0' } },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
  let report: { suites: ListSuite[]; errors?: { message?: string }[] };
  try {
    report = JSON.parse(out.stdout.slice(out.stdout.indexOf('{')));
  } catch {
    cache = undefined;
    return { tests: [], error: (out.stderr || out.stdout).slice(0, 3000), at };
  }
  const byKey = new Map<string, CatalogTest>();
  const walk = (s: ListSuite, describes: string[], isFile: boolean) => {
    const here = isFile ? [] : [...describes, s.title];
    for (const spec of s.specs ?? []) {
      const titles = [...here, spec.title];
      const key = testKey(spec.file, titles);
      const entry =
        byKey.get(key) ??
        ({
          key,
          file: spec.file.replace(/\\/g, '/'),
          line: spec.line,
          title: titles.join(' › '),
          projects: [],
          kind: spec.file.replace(/\\/g, '/').split('/').at(-2) ?? '',
        } as CatalogTest);
      for (const t of spec.tests) if (!entry.projects.includes(t.projectName)) entry.projects.push(t.projectName);
      byKey.set(key, entry);
    }
    for (const c of s.suites ?? []) walk(c, here, false);
  };
  for (const s of report.suites) walk(s, [], true);
  const error = report.errors?.map((e) => e.message).join('\n');
  return { tests: [...byKey.values()], error: error || undefined, at };
}
