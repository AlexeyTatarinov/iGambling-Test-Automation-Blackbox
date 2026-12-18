/** JSON API client and the shapes the server returns. */
import type { Explanation } from '../../lib/explain';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `${res.status} ${res.statusText}`, res.status);
  return data as T;
}
export const get = <T,>(url: string) => api<T>('GET', url);

export type Role = 'admin' | 'viewer';
export type Lang = 'ru' | 'uk' | 'en';
export interface User {
  id: number;
  username: string;
  role: Role;
  lang: Lang;
  createdAt: string;
}

export type TestStatus = 'passed' | 'failed' | 'flaky' | 'skipped';
export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'stopped';
export type Verdict = 'site-bug' | 'test-bug' | 'environment' | 'ignored';
export type BugStatus = 'open' | 'fixed' | 'reopened' | 'closed';
export type Severity = 'critical' | 'high' | 'medium' | 'low';

export interface Summary {
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  total: number;
  duration: number;
}

export interface Run {
  id: string;
  label: string;
  trigger: 'manual' | 'schedule' | 'github';
  scheduleId?: string;
  projects: string[];
  targets?: string[];
  grep?: string;
  status: RunStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  summary?: Summary;
  errors: string[];
  hasHtml: boolean;
}

export interface Attachment {
  id: number;
  name: string;
  contentType: string;
  path: string;
}

export interface TestResult {
  runId: string;
  id: string;
  project: string;
  key: string;
  file: string;
  line: number;
  title: string;
  status: TestStatus;
  duration: number;
  retries: number;
  error?: string;
  skipReason?: string;
  /** Readable description of a failure. */
  explain?: Explanation;
  attachments: Attachment[];
}

export interface Triage {
  verdict: Verdict;
  note: string;
  link?: string;
  bugId?: number;
  updatedAt: string;
}

export interface TestState extends TestResult {
  lastRunAt: string;
  failingSince?: string;
  history: { runId: string; at: string; status: TestStatus }[];
  triage?: Triage;
}

export interface BugPoint {
  runId: string;
  at: string;
  present: boolean;
  regression: boolean;
}

export interface Bug {
  id: number;
  title: string;
  description: string;
  severity: Severity;
  closed: boolean;
  createdAt: string;
  updatedAt: string;
  testIds: string[];
  status: BugStatus;
  firstSeen?: string;
  lastSeen?: string;
  regressions: number;
  timeline: BugPoint[];
}

export interface Annotation {
  id: number;
  attachmentId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  note: string;
}

export interface Evidence {
  title: string;
  project: string;
  runId: string;
  error?: string;
  explain?: Explanation;
  attachments: Attachment[];
  annotations: Annotation[];
}

export interface DayStat {
  day: string;
  open: number;
  found: number;
  fixed: number;
  reopened: number;
  runs: number;
}

export interface Dashboard {
  days: DayStat[];
  bugs: Bug[];
  runs: { id: string; label: string; at: string; finishedAt?: string; projects: string[]; bugs: number }[];
  sites: { id: string; geo: string; baseUrl?: string }[];
}

export interface Status {
  active?: Run;
  queued: Run[];
  schedules: { id: string; next?: string; valid: boolean }[];
  schedulerOn: boolean;
  sessions: { site: string; savedAt?: string; autoLogin: boolean }[];
  sites: { id: string; baseUrl: string; geo: string; currency: string; languages: string[]; proxy: boolean }[];
  trackers: { id: string; name: string; configured: boolean; implemented: boolean }[];
  serverTime: string;
}

export const attachmentUrl = (id: number) => `/api/attachments/${id}`;
