/**
 * Tests and bugs over time.
 *
 * A test state is the latest result of one test plus its recent history.
 * A bug is a confirmed site defect linked to one or more tests. In every run
 * that contains one of its tests the bug is either present (a linked test
 * failed) or absent (they ran and none failed). From that sequence:
 *   open      present in the latest run, never absent in between
 *   fixed     absent in the latest run
 *   reopened  present again after having been absent (a regression)
 *   closed    archived by the admin
 */
import { getDb } from './db';
import { attachmentsOf, rowToResult, type StoredResult } from './runner';

export type Verdict = 'site-bug' | 'test-bug' | 'environment' | 'ignored';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type BugStatus = 'open' | 'fixed' | 'reopened' | 'closed';

export interface Triage {
  verdict: Verdict;
  note: string;
  link?: string;
  bugId?: number;
  updatedAt: string;
}

export interface TestState extends StoredResult {
  lastRunAt: string;
  /** Start of the current streak of failures. */
  failingSince?: string;
  /** Newest first. */
  history: { runId: string; at: string; status: StoredResult['status'] }[];
  triage?: Triage;
}

export interface BugPoint {
  runId: string;
  at: string;
  present: boolean;
  /** Present again after an absence. */
  regression: boolean;
}

export interface Bug {
  id: number;
  title: string;
  description: string;
  severity: Severity;
  closed: boolean;
  tracker?: string;
  trackerRef?: string;
  trackerUrl?: string;
  createdAt: string;
  updatedAt: string;
  testIds: string[];
  status: BugStatus;
  firstSeen?: string;
  lastSeen?: string;
  /** How many times it came back after being fixed. */
  regressions: number;
  /** Oldest first. */
  timeline: BugPoint[];
}

const runTime = (r: { started_at?: string | null; created_at: string }) => r.started_at ?? r.created_at;

function triageMap(): Map<string, Triage> {
  const rows = getDb().prepare('SELECT * FROM triage').all() as any[];
  return new Map(
    rows.map((t) => [t.test_id, { verdict: t.verdict, note: t.note, link: t.link ?? undefined, bugId: t.bug_id ?? undefined, updatedAt: t.updated_at }]),
  );
}

export function setTriage(testId: string, entry: { verdict: Verdict; note?: string; link?: string; bugId?: number } | null): void {
  const db = getDb();
  if (!entry) {
    db.prepare('DELETE FROM triage WHERE test_id = ?').run(testId);
    db.prepare('DELETE FROM bug_tests WHERE test_id = ?').run(testId);
    return;
  }
  db.prepare(
    `INSERT INTO triage (test_id,verdict,note,link,bug_id,updated_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(test_id) DO UPDATE SET verdict=excluded.verdict, note=excluded.note, link=excluded.link, bug_id=excluded.bug_id, updated_at=excluded.updated_at`,
  ).run(testId, entry.verdict, entry.note ?? '', entry.link ?? null, entry.verdict === 'site-bug' ? entry.bugId ?? null : null, new Date().toISOString());
  db.prepare('DELETE FROM bug_tests WHERE test_id = ?').run(testId);
  if (entry.verdict === 'site-bug' && entry.bugId) {
    db.prepare('INSERT OR IGNORE INTO bug_tests (bug_id,test_id) VALUES (?,?)').run(entry.bugId, testId);
  }
}

/** Latest state of every test seen in the last `depth` finished runs. */
export function testStates(depth = 60): TestState[] {
  const db = getDb();
  const runs = db
    .prepare(`SELECT id, created_at, started_at FROM runs WHERE total IS NOT NULL ORDER BY created_at DESC LIMIT ?`)
    .all(depth) as any[];
  if (!runs.length) return [];
  const order = new Map(runs.map((r, i) => [r.id, i]));
  const rows = db
    .prepare(`SELECT * FROM results WHERE run_id IN (${runs.map(() => '?').join(',')})`)
    .all(...runs.map((r) => r.id)) as any[];
  rows.sort((a, b) => order.get(a.run_id)! - order.get(b.run_id)!);

  const triage = triageMap();
  const states = new Map<string, TestState>();
  const atOf = new Map(runs.map((r) => [r.id, runTime(r)]));
  for (const r of rows) {
    let s = states.get(r.test_id);
    if (!s) {
      s = { ...rowToResult(r), lastRunAt: atOf.get(r.run_id)!, history: [], triage: triage.get(r.test_id) };
      states.set(r.test_id, s);
    }
    if (s.history.length < 20) s.history.push({ runId: r.run_id, at: atOf.get(r.run_id)!, status: r.status });
  }
  // Attachments only for the latest result of failing or flaky tests: that is what the UI opens.
  const byRun = new Map<string, Map<string, StoredResult['attachments']>>();
  for (const s of states.values()) {
    if (s.status !== 'failed' && s.status !== 'flaky') continue;
    if (!byRun.has(s.runId)) byRun.set(s.runId, attachmentsOf(s.runId));
    s.attachments = byRun.get(s.runId)!.get(s.id) ?? [];
    if (s.status === 'failed') {
      let since = s.lastRunAt;
      for (const h of s.history) {
        if (h.status === 'skipped') continue;
        if (h.status !== 'failed') break;
        since = h.at;
      }
      s.failingSince = since;
    }
  }
  return [...states.values()];
}

// ---------- bugs ----------

function rowToBug(b: any, testIds: string[], timeline: BugPoint[]): Bug {
  const present = timeline.filter((p) => p.present);
  const last = timeline.at(-1);
  const regressions = timeline.filter((p) => p.regression).length;
  let status: BugStatus;
  if (b.closed) status = 'closed';
  else if (last && !last.present) status = 'fixed';
  else if (lastStreakIsRegression(timeline)) status = 'reopened';
  else status = 'open';
  return {
    id: b.id,
    title: b.title,
    description: b.description,
    severity: b.severity,
    closed: !!b.closed,
    tracker: b.tracker ?? undefined,
    trackerRef: b.tracker_ref ?? undefined,
    trackerUrl: b.tracker_url ?? undefined,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
    testIds,
    status,
    firstSeen: present[0]?.at,
    lastSeen: present.at(-1)?.at,
    regressions,
    timeline,
  };
}

/** The current run of "present" points started with a regression. */
function lastStreakIsRegression(t: BugPoint[]): boolean {
  for (let i = t.length - 1; i >= 0; i--) {
    if (!t[i].present) return false;
    if (t[i].regression) return true;
  }
  return false;
}

function timelineFor(testIds: string[]): BugPoint[] {
  if (!testIds.length) return [];
  const rows = getDb()
    .prepare(
      `SELECT r.run_id, ru.created_at, ru.started_at,
              MAX(r.status = 'failed') AS any_failed,
              MAX(r.status IN ('passed','flaky')) AS any_ran
       FROM results r JOIN runs ru ON ru.id = r.run_id
       WHERE r.test_id IN (${testIds.map(() => '?').join(',')})
       GROUP BY r.run_id ORDER BY ru.created_at`,
    )
    .all(...testIds) as any[];
  const out: BugPoint[] = [];
  let seen = false;
  let absentSinceSeen = false;
  for (const r of rows) {
    if (!r.any_failed && !r.any_ran) continue; // only skipped: says nothing
    const present = !!r.any_failed;
    const regression = present && seen && absentSinceSeen;
    if (present) {
      seen = true;
      absentSinceSeen = false;
    } else if (seen) absentSinceSeen = true;
    out.push({ runId: r.run_id, at: runTime(r), present, regression });
  }
  return out;
}

export function listBugs(): Bug[] {
  const db = getDb();
  const links = db.prepare('SELECT bug_id, test_id FROM bug_tests').all() as any[];
  return (db.prepare('SELECT * FROM bugs ORDER BY id DESC').all() as any[]).map((b) => {
    const ids = links.filter((l) => l.bug_id === b.id).map((l) => l.test_id);
    return rowToBug(b, ids, timelineFor(ids));
  });
}

export function getBug(id: number): Bug | undefined {
  const b = getDb().prepare('SELECT * FROM bugs WHERE id = ?').get(id);
  if (!b) return undefined;
  const ids = (getDb().prepare('SELECT test_id FROM bug_tests WHERE bug_id = ?').all(id) as any[]).map((r) => r.test_id);
  return rowToBug(b, ids, timelineFor(ids));
}

export interface BugInput {
  title: string;
  description?: string;
  severity?: Severity;
  closed?: boolean;
}

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];

export function saveBug(id: number | null, input: BugInput): number {
  if (!input.title?.trim()) throw new Error('Bug title is required');
  const severity = input.severity ?? 'medium';
  if (!SEVERITIES.includes(severity)) throw new Error(`Unknown severity ${severity}`);
  const now = new Date().toISOString();
  const db = getDb();
  if (id == null) {
    const r = db
      .prepare('INSERT INTO bugs (title,description,severity,closed,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(input.title.trim(), input.description ?? '', severity, input.closed ? 1 : 0, now, now);
    return Number(r.lastInsertRowid);
  }
  db.prepare('UPDATE bugs SET title=?, description=?, severity=?, closed=?, updated_at=? WHERE id=?').run(
    input.title.trim(), input.description ?? '', severity, input.closed ? 1 : 0, now, id,
  );
  return id;
}

export function deleteBug(id: number): void {
  const db = getDb();
  db.prepare(`UPDATE triage SET bug_id = NULL WHERE bug_id = ?`).run(id);
  db.prepare('DELETE FROM bugs WHERE id = ?').run(id);
}

/** Latest failing results of a bug's tests, with attachments and annotations: the evidence shown in its card. */
export function bugEvidence(bug: Bug) {
  const db = getDb();
  const lastPresent = [...bug.timeline].reverse().find((p) => p.present);
  if (!lastPresent) return [];
  const atts = attachmentsOf(lastPresent.runId);
  const notes = db.prepare('SELECT * FROM annotations WHERE bug_id = ?').all(bug.id) as any[];
  return (
    db
      .prepare(`SELECT * FROM results WHERE run_id = ? AND status = 'failed' AND test_id IN (${bug.testIds.map(() => '?').join(',')})`)
      .all(lastPresent.runId, ...bug.testIds) as any[]
  ).map((r) => ({
    ...rowToResult(r, atts.get(r.test_id) ?? []),
    annotations: notes
      .filter((n) => (atts.get(r.test_id) ?? []).some((a) => a.id === n.attachment_id))
      .map((n) => ({ id: n.id, attachmentId: n.attachment_id, x: n.x, y: n.y, w: n.w, h: n.h, note: n.note })),
  }));
}

export function addAnnotation(bugId: number, a: { attachmentId: number; x: number; y: number; w: number; h: number; note?: string }): number {
  for (const v of [a.x, a.y, a.w, a.h]) if (!(v >= 0 && v <= 1)) throw new Error('Area must be inside the image');
  const r = getDb()
    .prepare('INSERT INTO annotations (bug_id,attachment_id,x,y,w,h,note,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(bugId, a.attachmentId, a.x, a.y, a.w, a.h, a.note ?? '', new Date().toISOString());
  return Number(r.lastInsertRowid);
}

export function deleteAnnotation(id: number): void {
  getDb().prepare('DELETE FROM annotations WHERE id = ?').run(id);
}

/** Attachment ids a viewer may open: evidence of confirmed bugs only. */
export function viewerCanSee(attachmentId: number): boolean {
  return !!getDb()
    .prepare(
      `SELECT 1 FROM attachments a JOIN bug_tests bt ON bt.test_id = a.test_id JOIN bugs b ON b.id = bt.bug_id
       WHERE a.id = ? LIMIT 1`,
    )
    .get(attachmentId);
}

// ---------- dashboard ----------

export interface DayStat {
  day: string;
  open: number;
  found: number;
  fixed: number;
  reopened: number;
  runs: number;
}

/** Per day: bugs open at the end of the day, newly found, fixed and reopened that day. */
export function dailyStats(bugs: Bug[], days = 30, timeZone = 'UTC'): DayStat[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayOf = (iso: string) => fmt.format(new Date(iso));
  const list: string[] = [];
  for (let i = days - 1; i >= 0; i--) list.push(dayOf(new Date(Date.now() - i * 864e5).toISOString()));
  const stats = new Map(list.map((d) => [d, { day: d, open: 0, found: 0, fixed: 0, reopened: 0, runs: 0 }]));

  const runs = getDb().prepare('SELECT created_at, started_at FROM runs WHERE total IS NOT NULL').all() as any[];
  for (const r of runs) {
    const s = stats.get(dayOf(runTime(r)));
    if (s) s.runs++;
  }
  for (const bug of bugs) {
    const t = bug.timeline;
    t.forEach((p, i) => {
      const s = stats.get(dayOf(p.at));
      if (!s) return;
      const prev = t[i - 1];
      if (p.present && !t.slice(0, i).some((x) => x.present)) s.found++;
      if (p.regression) s.reopened++;
      if (!p.present && prev?.present) s.fixed++;
    });
    // Open at the end of each day = the last point on or before that day was "present".
    for (const d of list) {
      if (bug.closed && dayOf(bug.updatedAt) <= d) continue;
      const last = [...t].reverse().find((p) => dayOf(p.at) <= d);
      if (last?.present) stats.get(d)!.open++;
    }
  }
  return [...stats.values()];
}

/** Runs with how many confirmed bugs each one found. */
export function runsWithBugCounts(limit = 100) {
  const db = getDb();
  const runs = db.prepare('SELECT * FROM runs WHERE total IS NOT NULL ORDER BY created_at DESC LIMIT ?').all(limit) as any[];
  const counts = db
    .prepare(
      `SELECT r.run_id, COUNT(DISTINCT bt.bug_id) AS bugs FROM results r
       JOIN bug_tests bt ON bt.test_id = r.test_id JOIN bugs b ON b.id = bt.bug_id AND b.closed = 0
       WHERE r.status = 'failed' GROUP BY r.run_id`,
    )
    .all() as any[];
  const byRun = new Map(counts.map((c) => [c.run_id, c.bugs]));
  return runs.map((r) => ({
    id: r.id,
    label: r.label,
    at: runTime(r),
    finishedAt: r.finished_at,
    projects: JSON.parse(r.projects),
    bugs: byRun.get(r.id) ?? 0,
  }));
}
