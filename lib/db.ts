/**
 * SQLite database (Node's built-in node:sqlite): runs, per-test results,
 * attachments, triage, bugs, screenshot annotations, users and sessions.
 * Screenshots, videos and traces stay on disk under data/runs/<id>; the
 * database keeps their paths.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA } from './paths';

export const DB_FILE = process.env.DB_FILE ? path.resolve(process.env.DB_FILE) : path.join(DATA, 'qa.db');

/** Each entry runs once, in order; the number of applied entries is the schema version. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    trigger TEXT NOT NULL,              -- manual | schedule | github
    schedule_id TEXT,
    projects TEXT NOT NULL,             -- JSON array
    targets TEXT NOT NULL DEFAULT '[]', -- JSON array
    grep TEXT,
    status TEXT NOT NULL,               -- queued | running | passed | failed | error | stopped
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    exit_code INTEGER,
    passed INTEGER, failed INTEGER, flaky INTEGER, skipped INTEGER, total INTEGER, duration INTEGER,
    errors TEXT NOT NULL DEFAULT '[]',  -- JSON array
    has_html INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX runs_created ON runs(created_at DESC);

  CREATE TABLE results (
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    test_id TEXT NOT NULL,              -- "<project>|<key>": the same test across runs
    project TEXT NOT NULL,
    site TEXT,
    kind TEXT,                          -- public | auth | setup | unit
    key TEXT NOT NULL,
    file TEXT NOT NULL,
    line INTEGER NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,               -- passed | failed | flaky | skipped
    duration INTEGER NOT NULL,
    retries INTEGER NOT NULL,
    error TEXT,
    skip_reason TEXT,
    PRIMARY KEY (run_id, test_id)
  );
  CREATE INDEX results_test ON results(test_id);
  CREATE INDEX results_status ON results(status);

  CREATE TABLE attachments (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    test_id TEXT NOT NULL,
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    path TEXT NOT NULL                  -- relative to data/runs/<run_id>
  );
  CREATE INDEX attachments_test ON attachments(run_id, test_id);

  -- What a failing test is, decided by the admin.
  CREATE TABLE triage (
    test_id TEXT PRIMARY KEY,
    verdict TEXT NOT NULL,              -- site-bug | test-bug | environment | ignored
    note TEXT NOT NULL DEFAULT '',
    link TEXT,
    bug_id INTEGER REFERENCES bugs(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
  );

  -- Confirmed site bugs: what the viewer dashboard shows. One bug can break several tests.
  CREATE TABLE bugs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused: ids may be quoted in tickets
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'medium', -- critical | high | medium | low
    closed INTEGER NOT NULL DEFAULT 0,       -- archived by the admin (won't fix, duplicate)
    tracker TEXT,                            -- clickup | jira, once integrated
    tracker_ref TEXT,
    tracker_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE bug_tests (
    bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
    test_id TEXT NOT NULL,
    PRIMARY KEY (bug_id, test_id)
  );
  CREATE INDEX bug_tests_test ON bug_tests(test_id);

  -- Highlighted areas on a screenshot: fractions of the image (0..1), so they scale.
  CREATE TABLE annotations (
    id INTEGER PRIMARY KEY,
    bug_id INTEGER NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
    attachment_id INTEGER NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,                 -- admin | viewer
    lang TEXT NOT NULL DEFAULT 'ru',    -- ru | uk | en
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE audit (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    username TEXT,
    action TEXT NOT NULL,
    details TEXT
  );
  `,
  `
  -- Bonus checker: pool of test accounts, queue of checks, bonuses already checked.
  CREATE TABLE bonus_accounts (
    id TEXT PRIMARY KEY,                -- also the name of the saved session: .auth/<id>.json
    site TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'free', -- free | busy | cleanup | review | out
    has_real_money INTEGER NOT NULL DEFAULT 0,
    until TEXT,                         -- review: when the bonus is removed anyway
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE bonus_checks (
    id INTEGER PRIMARY KEY,
    site TEXT NOT NULL,
    account TEXT,
    status TEXT NOT NULL,               -- draft | funding (waits for a deposit, since started_at) | queued | running | done
    request TEXT NOT NULL,              -- JSON
    verdict TEXT,
    report TEXT,                        -- JSON
    origin TEXT,                        -- JSON: the Telegram chat, thread, author and status message
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX bonus_checks_status ON bonus_checks(status, id);
  CREATE TABLE bonus_seen (
    account TEXT NOT NULL,
    instance_id TEXT NOT NULL,
    check_id INTEGER NOT NULL,
    PRIMARY KEY (account, instance_id)
  );
  `,
  `
  -- The player's number on the site: a person credits a deposit in the CRM by it.
  ALTER TABLE bonus_accounts ADD COLUMN player_id TEXT NOT NULL DEFAULT '';
  `,
];

let db: DatabaseSync | undefined;

export function getDb(): DatabaseSync {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const fresh = !fs.existsSync(DB_FILE);
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (fresh) importLegacyFiles(db);
  return db;
}

export function tx<T>(fn: () => T): T {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const out = fn();
    d.exec('COMMIT');
    return out;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

/** Earlier versions kept runs in data/runs/<id>/{meta,tests}.json and triage in data/triage.json. */
function importLegacyFiles(d: DatabaseSync): void {
  const runsDir = path.join(DATA, 'runs');
  if (!fs.existsSync(runsDir)) return;
  const insertRun = d.prepare(`INSERT OR IGNORE INTO runs
    (id,label,trigger,schedule_id,projects,targets,grep,status,created_at,started_at,finished_at,exit_code,passed,failed,flaky,skipped,total,duration,errors,has_html)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertResult = d.prepare(`INSERT OR IGNORE INTO results
    (run_id,test_id,project,site,kind,key,file,line,title,status,duration,retries,error,skip_reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertAtt = d.prepare('INSERT INTO attachments (run_id,test_id,name,content_type,path) VALUES (?,?,?,?,?)');
  d.exec('BEGIN');
  for (const id of fs.readdirSync(runsDir)) {
    const metaFile = path.join(runsDir, id, 'meta.json');
    if (!fs.existsSync(metaFile)) continue;
    const m = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const s = m.summary ?? {};
    const status = m.status === 'running' || m.status === 'queued' ? 'error' : m.status;
    insertRun.run(m.id, m.label, m.trigger, m.scheduleId ?? null, JSON.stringify(m.projects), JSON.stringify(m.targets ?? []), m.grep ?? null,
      status, m.createdAt, m.startedAt ?? null, m.finishedAt ?? null, m.exitCode ?? null, s.passed ?? null, s.failed ?? null,
      s.flaky ?? null, s.skipped ?? null, s.total ?? null, s.duration ?? null, JSON.stringify(m.errors ?? []), m.hasHtml ? 1 : 0);
    const testsFile = path.join(runsDir, id, 'tests.json');
    if (!fs.existsSync(testsFile)) continue;
    for (const t of JSON.parse(fs.readFileSync(testsFile, 'utf8'))) {
      const [site, kind] = t.project.includes(':') ? t.project.split(':') : [null, t.project];
      insertResult.run(id, t.id, t.project, site, kind, t.key, t.file, t.line, t.title, t.status, t.duration, t.retries, t.error ?? null, t.skipReason ?? null);
      for (const a of t.attachments) insertAtt.run(id, t.id, a.name, a.contentType, a.path);
    }
  }
  const triageFile = path.join(DATA, 'triage.json');
  if (fs.existsSync(triageFile)) {
    const ins = d.prepare('INSERT OR IGNORE INTO triage (test_id,verdict,note,link,updated_at) VALUES (?,?,?,?,?)');
    for (const [testId, e] of Object.entries<any>(JSON.parse(fs.readFileSync(triageFile, 'utf8')))) {
      ins.run(testId, e.verdict, e.note ?? '', e.link ?? null, e.updatedAt);
    }
  }
  d.exec('COMMIT');
}
