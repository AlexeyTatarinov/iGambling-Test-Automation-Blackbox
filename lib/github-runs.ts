/**
 * Runs made on GitHub's servers by a private repository (scripts/ci-run.ts).
 * Each leaves an artifact "qa-run-<run id>-<attempt>", or several when it is split
 * into parts ("…-<part>", each one a run of its own); this module downloads the
 * new ones and adds them to the database, so they look like any local run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { DATA } from './paths';
import { readResults } from './results';
import { pruneRuns, readMeta, runPath, storeRun, type RunMeta } from './runner';
import { readEnvFile } from './store';

/** run.json, written next to results.json by scripts/ci-run.ts. */
export interface RemoteRun {
  label: string;
  projects: string[];
  startedAt: string;
  finishedAt: string;
  exitCode: number | null;
  /** The run folder on the machine that ran it: attachment paths start with it. */
  dir: string;
}

interface Artifact {
  id: number;
  name: string;
  expired: boolean;
}

/** Guards against a broken archive filling the disk. */
const MAX_UNPACKED = 5 * 1024 ** 3;

export function runIdFromArtifact(name: string): string | undefined {
  const m = /^qa-run-(\d+-\d+(?:-[a-z0-9]+)*)$/.exec(name);
  return m ? `gh-${m[1]}` : undefined;
}

function connection(): { repo: string; token: string; api: string } {
  const env = { ...process.env, ...readEnvFile() };
  const repo = env.GITHUB_RUNS_REPO?.trim() ?? '';
  const token = env.GITHUB_RUNS_TOKEN?.trim() ?? '';
  if (!repo || !token) throw new Error('Set GITHUB_RUNS_REPO and GITHUB_RUNS_TOKEN in Settings first');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('GITHUB_RUNS_REPO: use owner/name');
  return { repo, token, api: process.env.GITHUB_API_URL || 'https://api.github.com' };
}

async function request(url: string, token: string, timeoutMs: number): Promise<Response> {
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.ok) return res;
  if (res.status === 401) throw new Error('GitHub: the token is wrong or has expired');
  if (res.status === 403 || res.status === 404) throw new Error('GitHub: no access. Check the repository name and that the token may read its Actions');
  throw new Error(`GitHub answered ${res.status}`);
}

async function unzip(file: string, dest: string): Promise<void> {
  // yauzl itself refuses absolute names and names with "..".
  const zip = await yauzl.openPromise(file);
  let total = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      const out = path.join(dest, entry.fileName);
      if (entry.fileName.endsWith('/')) {
        fs.mkdirSync(out, { recursive: true });
        continue;
      }
      total += entry.uncompressedSize;
      if (total > MAX_UNPACKED) throw new Error('The archive is too large');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      await pipeline(await zip.openReadStreamPromise(entry), fs.createWriteStream(out));
    }
  } finally {
    zip.close();
  }
}

/** Puts an unpacked run folder into data/runs and the database. */
export function importRunFolder(id: string, from: string): void {
  const remote = JSON.parse(fs.readFileSync(path.join(from, 'run.json'), 'utf8')) as RemoteRun;
  const { tests, errors } = readResults(from, remote.dir);
  const meta: RunMeta = {
    id,
    label: remote.label,
    trigger: 'github',
    projects: remote.projects,
    targets: [],
    status: 'running',
    createdAt: remote.startedAt,
    startedAt: remote.startedAt,
    finishedAt: remote.finishedAt,
    exitCode: remote.exitCode,
    errors,
    hasHtml: fs.existsSync(path.join(from, 'html', 'index.html')),
  };
  const to = runPath(id);
  // A folder without a database row is left over from an import that was cut off.
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  storeRun(meta, tests, false);
}

export interface FetchResult {
  /** Ids of the runs added now. */
  imported: string[];
  /** Runs still going on GitHub. */
  running: number;
}

async function fetchNew(): Promise<FetchResult> {
  const { repo, token, api } = connection();
  const base = `${api}/repos/${repo}/actions`;
  const { artifacts } = (await (await request(`${base}/artifacts?per_page=100`, token, 30_000)).json()) as { artifacts: Artifact[] };
  const imported: string[] = [];
  for (const a of artifacts.reverse()) {
    const id = runIdFromArtifact(a.name);
    if (!id || a.expired || readMeta(id)) continue;
    const tmp = path.join(DATA, 'import', id);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    try {
      const zip = path.join(tmp, 'run.zip');
      const res = await request(`${base}/artifacts/${a.id}/zip`, token, 30 * 60_000);
      await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(zip));
      const dir = path.join(tmp, 'run');
      await unzip(zip, dir);
      importRunFolder(id, dir);
      imported.push(id);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (imported.length) pruneRuns();
  const active = (await (await request(`${base}/runs?per_page=20`, token, 30_000)).json()) as { workflow_runs: { status: string }[] };
  return { imported, running: active.workflow_runs.filter((r) => r.status !== 'completed').length };
}

let current: Promise<FetchResult> | undefined;
/** A second click while a download is going on waits for the same one. */
export function fetchGithubRuns(): Promise<FetchResult> {
  return (current ??= fetchNew().finally(() => (current = undefined)));
}
