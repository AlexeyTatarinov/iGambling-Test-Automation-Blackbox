import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, attachmentUrl, get, type Run, type TestResult, type TestState } from '../api';
import { dur, ErrorBox, fmtTime, Loading, projectLabel, RunBadge, runDuration, TestBadge, useConfirm, useToast, VerdictBadge } from '../components/ui';
import { useT } from '../i18n';
import { TriageDialog, useRerun } from './TriagePage';

export function RunPage() {
  const t = useT();
  const id = useParams().id!;
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const rerun = useRerun();
  const q = useQuery({
    queryKey: ['run', id],
    queryFn: () => get<{ meta: Run; tests: TestResult[] }>(`/runs/${id}`),
    refetchInterval: (query) => (['running', 'queued'].includes(query.state.data?.meta.status ?? '') ? 3000 : false),
  });
  const states = useQuery({ queryKey: ['tests-state'], queryFn: () => get<TestState[]>('/tests/state') });
  const [tab, setTab] = useState<'failed' | 'all' | 'log' | null>(null);
  const [filter, setFilter] = useState('');
  const [triage, setTriage] = useState<TestResult | null>(null);

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const { meta, tests } = q.data!;
  const live = meta.status === 'running' || meta.status === 'queued';
  const failed = tests.filter((x) => x.status === 'failed' || x.status === 'flaky');
  const current = tab ?? (live ? 'log' : failed.length ? 'failed' : 'all');
  const triageOf = (tid: string) => states.data?.find((s) => s.id === tid)?.triage;
  const s = meta.summary;

  const stop = async () => {
    try {
      await api('POST', `/runs/${id}/stop`);
      qc.invalidateQueries({ queryKey: ['run', id] });
    } catch (e) {
      toast.fail(e);
    }
  };
  const repeat = async () => {
    const run = await api<Run>('POST', '/runs', { projects: meta.projects, targets: meta.targets, grep: meta.grep, label: meta.label });
    navigate(`/runs/${run.id}`);
  };
  const remove = async () => {
    if (!confirm()) return;
    await api('DELETE', `/runs/${id}`);
    qc.invalidateQueries({ queryKey: ['runs'] });
    navigate('/runs');
  };

  return (
    <div className="stack">
      <div className="crumbs">
        <Link to="/runs">{t('runs')}</Link> / <b>{meta.label}</b>
      </div>
      <div className="page-head">
        <div>
          <div className="row">
            <RunBadge status={meta.status} />
            <h1>{meta.label}</h1>
          </div>
          <div className="muted" style={{ marginTop: 6 }}>
            {t(`trigger_${meta.trigger}`)} · {fmtTime(meta.startedAt ?? meta.createdAt, t)} · {dur(runDuration(meta))}
            {meta.grep && <> · “{meta.grep}”</>}
          </div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {live && (
            <button className="btn danger" onClick={stop}>
              ■ {t('stop')}
            </button>
          )}
          {meta.hasHtml && (
            <a className="btn" target="_blank" rel="noreferrer" href={`/files/runs/${meta.id}/html/index.html`}>
              {t('htmlReport')} ↗
            </a>
          )}
          {!live && (
            <>
              <button className="btn" onClick={repeat}>
                ↻ {t('rerun')}
              </button>
              <button className="btn ghost danger" onClick={remove}>
                {t('deleteRun')}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid kpis">
        <Num label={t('ts_passed')} v={s?.passed} color="var(--ok)" />
        <Num label={t('ts_failed')} v={s?.failed} color={s?.failed ? 'var(--bad)' : undefined} />
        <Num label={t('ts_flaky')} v={s?.flaky} color={s?.flaky ? 'var(--warn)' : undefined} />
        <Num label={t('ts_skipped')} v={s?.skipped} />
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {meta.projects.map((p) => (
          <span key={p} className="tag">
            {projectLabel(p)}
          </span>
        ))}
      </div>
      {meta.errors.length > 0 && (
        <div className="err">
          <b>{t('runErrors')}</b>
          <pre>{meta.errors.join('\n\n')}</pre>
        </div>
      )}

      <div className="tabs">
        <button className={`tab${current === 'failed' ? ' active' : ''}`} onClick={() => setTab('failed')}>
          {t('ts_failed')}
          <span className="n">{failed.length}</span>
        </button>
        <button className={`tab${current === 'all' ? ' active' : ''}`} onClick={() => setTab('all')}>
          {t('results')}
          <span className="n">{tests.length}</span>
        </button>
        <button className={`tab${current === 'log' ? ' active' : ''}`} onClick={() => setTab('log')}>
          {t('log')}
        </button>
      </div>

      {current === 'failed' && (
        <div className="card">
          {!failed.length && <div className="empty">{t('noFailures')}</div>}
          {failed.map((x) => (
            <div key={x.id} className="fail-card">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                    <TestBadge status={x.status} />
                    <VerdictBadge verdict={triageOf(x.id)?.verdict} />
                    <span className="tag">{projectLabel(x.project)}</span>
                  </div>
                  <div className="fail-title">{x.title}</div>
                  <div className="faint small mono">
                    {x.file}:{x.line}
                  </div>
                </div>
                <div className="row">
                  <button className="btn sm primary" onClick={() => setTriage(x)}>
                    {t('verdict')}
                  </button>
                  <button className="btn sm" onClick={() => rerun(x)}>
                    ↻ {t('rerun')}
                  </button>
                </div>
              </div>
              {x.error && (
                <div className="err" style={{ marginTop: 10 }}>
                  <pre>{x.error}</pre>
                </div>
              )}
              <Attachments test={x} />
            </div>
          ))}
        </div>
      )}

      {current === 'all' && (
        <>
          <input placeholder={t('search')} value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 320 }} />
          <div className="card" style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <tbody>
                {tests
                  .filter((x) => x.title.toLowerCase().includes(filter.toLowerCase()))
                  .map((x) => (
                    <tr key={x.id}>
                      <td>
                        <TestBadge status={x.status} />
                      </td>
                      <td>
                        {x.title}
                        {x.skipReason && <div className="faint small">{x.skipReason}</div>}
                        <div className="faint small mono">
                          {x.file}:{x.line}
                        </div>
                      </td>
                      <td className="hide-mobile">
                        <span className="tag">{projectLabel(x.project)}</span>
                      </td>
                      <td className="num muted">{dur(x.duration)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {current === 'log' && <Log id={id} live={live} />}
      {triage && <TriageDialog test={{ ...triage, triage: triageOf(triage.id) }} onClose={() => setTriage(null)} />}
    </div>
  );
}

function Num({ label, v, color }: { label: string; v?: number; color?: string }) {
  return (
    <div className="card kpi">
      <div className="label">{label}</div>
      <div className="value" style={{ color }}>
        {v ?? '—'}
      </div>
    </div>
  );
}

function Attachments({ test }: { test: TestResult }) {
  const t = useT();
  const imgs = test.attachments.filter((a) => a.contentType.startsWith('image/'));
  const other = test.attachments.filter((a) => !a.contentType.startsWith('image/'));
  const label = (n: string) => (n === 'trace' ? t('trace') : n === 'video' ? t('video') : n);
  return (
    <>
      {imgs.length > 0 && (
        <div className="shots">
          {imgs.map((a) => (
            <a key={a.id} href={attachmentUrl(a.id)} target="_blank" rel="noreferrer">
              <img loading="lazy" src={attachmentUrl(a.id)} title={a.name} alt={a.name} />
            </a>
          ))}
        </div>
      )}
      {other.length > 0 && (
        <div className="att-links">
          {other.map((a) => (
            <a key={a.id} target="_blank" rel="noreferrer" href={attachmentUrl(a.id)}>
              {label(a.name)}
            </a>
          ))}
        </div>
      )}
    </>
  );
}

function Log({ id, live }: { id: string; live: boolean }) {
  const [text, setText] = useState('');
  const from = useRef(0);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stopped = false;
    from.current = 0;
    setText('');
    const pull = async () => {
      const r = await get<{ text: string; next: number }>(`/runs/${id}/log?from=${from.current}`).catch(() => null);
      if (!r || stopped || !r.text) return;
      from.current = r.next;
      const box = el.current;
      const atBottom = !box || box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
      setText((s) => s + r.text);
      if (atBottom) requestAnimationFrame(() => box && (box.scrollTop = box.scrollHeight));
    };
    pull();
    const timer = live ? setInterval(pull, 1500) : undefined;
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [id, live]);
  return (
    <div className="log" ref={el}>
      {text}
    </div>
  );
}
