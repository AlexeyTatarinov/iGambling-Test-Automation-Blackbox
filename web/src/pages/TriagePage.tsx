import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, get, type Bug, type Run, type Severity, type TestResult, type TestState, type Triage, type Verdict } from '../api';
import { explanationText, FailureCard, groupByCause, type Explanation } from '../components/Failure';
import { BugBadge, Dots, ErrorBox, Field, firstLine, fmtTime, Loading, Modal, useToast, VerdictBadge } from '../components/ui';
import { useT } from '../i18n';

type Group = { key: string; explain?: Explanation; tests: TestState[] };

const VERDICTS: Verdict[] = ['site-bug', 'test-bug', 'environment', 'ignored'];

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Runs just these checks again. */
export function useRerun() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  return async (tests: Pick<TestResult, 'project' | 'title'>[]) => {
    try {
      const run = await api<Run>('POST', '/runs', {
        projects: [...new Set(tests.map((x) => x.project))],
        grep: [...new Set(tests.map((x) => escapeRegex(x.title)))].join('|'),
        label: `${t('rerun')}: ${tests[0].title.slice(0, 60)}${tests.length > 1 ? ` +${tests.length - 1}` : ''}`,
      });
      navigate(`/runs/${run.id}`);
    } catch (e) {
      toast.fail(e);
    }
  };
}

export function TriagePage() {
  const t = useT();
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [editing, setEditing] = useState<Group | null>(null);
  const rerun = useRerun();
  const q = useQuery({ queryKey: ['tests-state'], queryFn: () => get<TestState[]>('/tests/state') });
  const bugs = useQuery({ queryKey: ['bugs'], queryFn: () => get<Bug[]>('/bugs') });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;

  const failing = q.data!.filter((s) => s.status === 'failed').sort((a, b) => (a.failingSince ?? '').localeCompare(b.failingSince ?? ''));
  // Likely site bugs first, proxy and network hiccups last.
  const rank = { site: 0, check: 1, env: 2 };
  const order = (g: Group) => rank[g.explain?.likely ?? 'check'];
  const open = groupByCause(failing.filter((s) => !s.triage)).sort((a, b) => order(a) - order(b));
  const done = groupByCause(failing.filter((s) => s.triage)).sort((a, b) => order(a) - order(b));
  const groups = tab === 'open' ? open : done;
  const bugOf = (id?: number) => bugs.data?.find((b) => b.id === id);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{t('triageTitle')}</h1>
          <div className="muted">{t('triageSubtitle')}</div>
        </div>
      </div>
      <div className="tabs">
        <button className={`tab${tab === 'open' ? ' active' : ''}`} onClick={() => setTab('open')}>
          {t('unreviewed')}
          <span className="n">{open.length}</span>
        </button>
        <button className={`tab${tab === 'done' ? ' active' : ''}`} onClick={() => setTab('done')}>
          {t('reviewed')}
          <span className="n">{done.length}</span>
        </button>
      </div>
      <div className="card">
        {!groups.length && <div className="empty">{t('noFailures')}</div>}
        {groups.map((g) => {
          const s = g.tests[0];
          const bug = bugOf(s.triage?.bugId);
          return (
            <FailureCard
              key={g.key}
              explain={g.explain}
              tests={g.tests}
              badges={
                <>
                  {s.triage && <VerdictBadge verdict={s.triage.verdict} />}
                  <Dots history={s.history} />
                  <span className="faint small">{t('failingSince', { t: fmtTime(s.failingSince, t) })}</span>
                </>
              }
              actions={
                <>
                  <button className="btn sm primary" onClick={() => setEditing(g)}>
                    {t('verdict')}
                  </button>
                  <button className="btn sm" onClick={() => rerun(g.tests)}>
                    ↻ {t('rerun')}
                  </button>
                  <Link className="btn sm ghost" to={`/runs/${s.runId}`}>
                    {t('run')} →
                  </Link>
                </>
              }
              extra={
                <>
                  {bug && (
                    <div className="small" style={{ marginTop: 8 }}>
                      ⚑ <Link to={`/bugs/${bug.id}`}>#{bug.id} {bug.title}</Link> <BugBadge status={bug.status} />
                    </div>
                  )}
                  {s.triage?.note && <div className="small" style={{ marginTop: 4 }}>💬 {s.triage.note}</div>}
                </>
              }
            />
          );
        })}
      </div>
      {editing && <TriageDialog tests={editing.tests} explain={editing.explain} triage={editing.tests[0].triage} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** One verdict for every check with the same cause. */
export function TriageDialog({
  tests,
  explain,
  triage: cur,
  onClose,
}: {
  tests: Pick<TestResult, 'id' | 'title' | 'project' | 'error'>[];
  explain?: Explanation;
  triage?: Triage;
  onClose: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const bugs = useQuery({ queryKey: ['bugs'], queryFn: () => get<Bug[]>('/bugs') });
  const [verdict, setVerdict] = useState<Verdict | null>(cur?.verdict ?? null);
  const [note, setNote] = useState(cur?.note ?? '');
  const [link, setLink] = useState(cur?.link ?? '');
  const [bugId, setBugId] = useState<number | 'new'>(cur?.bugId ?? 'new');
  const [title, setTitle] = useState(explain?.title[t.lang] ?? tests[0].title);
  const [severity, setSeverity] = useState<Severity>('medium');

  const save = async () => {
    try {
      let id = bugId === 'new' ? undefined : bugId;
      if (verdict === 'site-bug' && bugId === 'new') {
        const bug = await api<Bug>('POST', '/bugs', { title, severity, description: explain ? explanationText(explain, t.lang) : firstLine(tests[0].error), testIds: [] });
        id = bug.id;
      }
      for (const x of tests) {
        await api('PUT', '/triage', { id: x.id, verdict, note, link, bugId: verdict === 'site-bug' ? id : undefined });
      }
      for (const k of ['tests-state', 'bugs', 'dashboard', 'run']) qc.invalidateQueries({ queryKey: [k] });
      toast.ok(t('saved'));
      onClose();
    } catch (e) {
      toast.fail(e);
    }
  };

  const activeBugs = (bugs.data ?? []).filter((b) => !b.closed);
  return (
    <Modal
      title={t('verdict')}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={save}>
            {t('save')}
          </button>
        </>
      }
    >
      <div className="stack">
        <div>
          <div className="fail-title">{explain?.title[t.lang] ?? tests[0].title}</div>
          <div className="muted small">{t('checksN', { n: tests.length })}</div>
        </div>
        <div className="seg">
          {VERDICTS.map((v) => (
            <button key={v} className={verdict === v ? 'active' : ''} onClick={() => setVerdict(v)}>
              <VerdictBadge verdict={v} />
            </button>
          ))}
          <button className={!verdict ? 'active' : ''} onClick={() => setVerdict(null)}>
            {t('clearVerdict')}
          </button>
        </div>
        {verdict === 'site-bug' && (
          <div className="card card-body stack" style={{ background: 'var(--bad-soft)', borderColor: '#fecdca' }}>
            <Field label={t('attachToBug')}>
              <select value={bugId} onChange={(e) => setBugId(e.target.value === 'new' ? 'new' : Number(e.target.value))}>
                <option value="new">+ {t('createBugFromTest')}</option>
                {activeBugs.map((b) => (
                  <option key={b.id} value={b.id}>
                    #{b.id} {b.title}
                  </option>
                ))}
              </select>
            </Field>
            {bugId === 'new' && (
              <>
                <Field label={t('bugTitle')}>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} />
                </Field>
                <Field label={t('severity')}>
                  <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
                    {(['critical', 'high', 'medium', 'low'] as Severity[]).map((s) => (
                      <option key={s} value={s}>
                        {t(`sev_${s}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}
          </div>
        )}
        <Field label={t('note')}>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label={t('link')}>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
        </Field>
      </div>
    </Modal>
  );
}

