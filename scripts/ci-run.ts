/**
 * One run on a CI server, without the web UI. Made for a private repository that
 * keeps the real configuration; see docs/GITHUB-RUNS.ru.md.
 *
 *   KINDS=public,games SITES=a,b RUN_DIR=out npx tsx scripts/ci-run.ts
 *
 * KINDS  public | games | auth | unit, comma separated
 * SITES  site ids; empty = all enabled sites
 * Writes RUN_DIR with the same files as a local run, plus run.json for the import
 * (lib/github-runs.ts). Found bugs are not an error: it fails only when nothing ran.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { proxyFor, selectedSites } from '../config/sites';
import type { RemoteRun } from '../lib/github-runs';
import { ROOT } from '../lib/paths';
import { readResults, summarize } from '../lib/results';

function fail(message: string): never {
  console.log(`::error::${message}`);
  process.exit(1);
}

const KINDS = ['public', 'games', 'auth', 'unit'];
const kinds = (process.env.KINDS ?? '').split(',').map((k) => k.trim()).filter(Boolean);
if (!kinds.length || kinds.some((k) => !KINDS.includes(k))) fail(`KINDS: use ${KINDS.join(', ')}`);
if (!process.env.RUN_DIR) fail('RUN_DIR is not set');
const dir = path.resolve(process.env.RUN_DIR!);
fs.mkdirSync(dir, { recursive: true });

const needSites = kinds.some((k) => k !== 'unit');
const sites = needSites ? selectedSites() : [];
for (const s of sites) {
  let proxy: ReturnType<typeof proxyFor>;
  try {
    proxy = proxyFor(s);
  } catch {
    fail(`${s.proxyEnv}: wrong format, use host:port:user:pass`);
  }
  // Without a proxy the site would be opened from the wrong country.
  if (!proxy) fail(`The secret ${s.proxyEnv} is not set`);
  // GitHub masks a secret only as a whole; its parts can show up in errors.
  for (const part of [proxy.password, proxy.username, proxy.server]) if (part) console.log(`::add-mask::${part}`);
}

async function main() {
  const projects = kinds.flatMap((k) => (k === 'unit' ? ['unit'] : sites.map((s) => `${s.id}:${k}`)));
  const startedAt = new Date().toISOString();
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test',
      ...projects.map((p) => `--project=${p}`),
      // Stop before the server does, so that the results are still written.
      `--global-timeout=${Number(process.env.MAX_MINUTES || 75) * 60_000}`,
    ],
    // Real-money spins never run here, whatever the environment says.
    { cwd: ROOT, env: { ...process.env, RUN_DIR: dir, FORCE_COLOR: '0', ALLOW_REAL_SPINS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  // Shown live on GitHub and kept for the web UI.
  const log = fs.createWriteStream(path.join(dir, 'log.txt'));
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => {
      log.write(chunk);
      process.stdout.write(chunk);
    });
  }
  const exitCode = await new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', resolve);
  });
  await new Promise<void>((resolve) => log.end(resolve));

  const run: RemoteRun = {
    label: `GitHub: ${kinds.join(', ')}`,
    projects,
    startedAt,
    finishedAt: new Date().toISOString(),
    exitCode,
    dir,
  };
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run, null, 2));
  // It repeats every screenshot and video; the web UI shows them without it.
  fs.rmSync(path.join(dir, 'html'), { recursive: true, force: true });

  const { tests, errors } = readResults(dir);
  const s = summarize(tests);
  const line = `${s.passed} passed, ${s.failed} failed, ${s.flaky} flaky, ${s.skipped} skipped`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${run.label}\n\n${line}\n`);
  if (!tests.length) fail(errors[0]?.split('\n')[0] ?? 'No tests ran');
}

main().catch((e) => fail((e as Error).message));
