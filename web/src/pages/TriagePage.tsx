import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, get, type Bug, type Run, type Severity, type TestResult, type TestState, type Triage, type Verdict } from '../api';
import { BugBadge, Dots, ErrorBox, Field, firstLine, fmtTime, Loading, Modal, projectLabel, useToast, VerdictBadge } from '../components/ui';
import { useT } from '../i18n';

const VERDICTS: Verdict[] = ['site-bug', 'test-bug', 'environment', 'ignored'];

export function useRerun() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  return async (test: Pick<TestResult, 'project' | 'file' | 'line' | 'title'>) => {
    try {
      const run = await api<Run>('POST', '/runs', {
        projects: [test.project],
        targets: [`${test.file}:${test.line}`],
        label: `${t('rerun')}: ${test.title.slice(0, 60)}`,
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
  const [editing, setEditing] = useState<TestState | null>(null);
  const rerun = useRerun();
  const q = useQuery({ queryKey: ['tests-state'], queryFn: () => get<TestState[]>('/tests/state') });
  const bugs = useQuery({ queryKey: ['bugs'], queryFn: () => get<Bug[]>('/bugs') });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;

  const failing = q.data!.filter((s) => s.status === 'failed').sort((a, b) => (a.failingSince ?? '').localeCompare(b.failingSince ?? ''));
  const open = failing.filter((s) => !s.triage);
  const done = failing.filter((s) => s.triage);
  const list = tab === 'open' ? open : done;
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
        {!list.length && <div className="empty">{t('noFailures')}</div>}
        {list.map((s) => {
          const bug = bugOf(s.triage?.bugId);
          return (
            <div key={s.id} className="fail-card">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                    <VerdictBadge verdict={s.triage?.verdict} />
                    <span className="tag">{projectLabel(s.project)}</span>
                    <Dots history={s.history} />
                    <span className="faint small">{t('failingSince', { t: fmtTime(s.failingSince, t) })}</span>
                  </div>
                  <div className="fail-title">{s.title}</div>
                  <div className="err small" style={{ marginTop: 6 }}>
                    {firstLine(s.error)}
                  </div>
                  {bug && (
                    <div className="small" style={{ marginTop: 6 }}>
                      ⚑ <Link to={`/bugs/${bug.id}`}>#{bug.id} {bug.title}</Link> <BugBadge status={bug.status} />
                    </div>
                  )}
                  {s.triage?.note && <div className="small" style={{ marginTop: 4 }}>💬 {s.triage.note}</div>}
                </div>
                <div className="row">
                  <button className="btn sm primary" onClick={() => setEditing(s)}>
                    {t('verdict')}
                  </button>
                  <button className="btn sm" onClick={() => rerun(s)}>
                    ↻ {t('rerun')}
                  </button>
                  <Link className="btn sm ghost" to={`/runs/${s.runId}`}>
                    {t('run')} →
                  </Link>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {editing && <TriageDialog test={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function TriageDialog({ test, onClose }: { test: Pick<TestState, 'id' | 'title' | 'project' | 'error'> & { triage?: Triage }; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const bugs = useQuery({ queryKey: ['bugs'], queryFn: () => get<Bug[]>('/bugs') });
  const cur = test.triage;
  const [verdict, setVerdict] = useState<Verdict | null>(cur?.verdict ?? null);
  const [note, setNote] = useState(cur?.note ?? '');
  const [link, setLink] = useState(cur?.link ?? '');
  const [bugId, setBugId] = useState<number | 'new'>(cur?.bugId ?? 'new');
  const [title, setTitle] = useState(test.title);
  const [severity, setSeverity] = useState<Severity>('medium');

  const save = async () => {
    try {
      let id = bugId === 'new' ? undefined : bugId;
      if (verdict === 'site-bug' && bugId === 'new') {
        const bug = await api<Bug>('POST', '/bugs', { title, severity, description: firstLine(test.error), testIds: [] });
        id = bug.id;
      }
      await api('PUT', '/triage', { id: test.id, verdict, note, link, bugId: verdict === 'site-bug' ? id : undefined });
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
          <div className="fail-title">{test.title}</div>
          <div className="muted small">{projectLabel(test.project)}</div>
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

