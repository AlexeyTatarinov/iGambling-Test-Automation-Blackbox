import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, get, type Run } from '../api';
import { dur, ErrorBox, fmtTime, Loading, projectLabel, RunBadge, runDuration, useToast } from '../components/ui';
import { useT } from '../i18n';

export function RunsPage({ onNew }: { onNew: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [fetching, setFetching] = useState(false);
  const fetchGithub = async () => {
    setFetching(true);
    try {
      const r = await api<{ imported: string[]; running: number }>('POST', '/runs/github');
      const done = r.imported.length ? `${t('githubImported')}: ${r.imported.length}` : t('githubNothing');
      toast.ok(r.running ? `${done}. ${t('githubRunning')}: ${r.running}` : done);
      if (r.imported.length) void qc.invalidateQueries();
    } catch (e) {
      toast.fail(e);
    } finally {
      setFetching(false);
    }
  };
  const q = useQuery({
    queryKey: ['runs'],
    queryFn: () => get<Run[]>('/runs?limit=200'),
    refetchInterval: (query) => (query.state.data?.some((r) => r.status === 'running' || r.status === 'queued') ? 3000 : 20_000),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const runs = q.data!;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('runs')}</h1>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn" onClick={fetchGithub} disabled={fetching}>
            ⤓ {t(fetching ? 'githubFetching' : 'githubFetch')}
          </button>
          <button className="btn primary" onClick={onNew}>
            ▶ {t('newRun')}
          </button>
        </div>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        {!runs.length ? (
          <div className="empty">{t('noRuns')}</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>{t('status')}</th>
                <th>{t('run')}</th>
                <th className="hide-mobile">{t('started')}</th>
                <th className="num hide-mobile">{t('duration')}</th>
                <th>{t('results')}</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} onClick={() => navigate(`/runs/${r.id}`)} style={{ cursor: 'pointer' }}>
                  <td>
                    <RunBadge status={r.status} />
                  </td>
                  <td>
                    <b>{r.label}</b>
                    <div className="faint small">
                      {t(`trigger_${r.trigger}`)} · {r.projects.map(projectLabel).join(', ')}
                    </div>
                  </td>
                  <td className="muted hide-mobile nowrap">{fmtTime(r.startedAt ?? r.createdAt, t)}</td>
                  <td className="num muted hide-mobile">{dur(runDuration(r))}</td>
                  <td className="nowrap">
                    {r.summary ? (
                      <span className="counts">
                        <span style={{ color: 'var(--ok)' }}>✓ {r.summary.passed}</span>{' '}
                        {r.summary.failed > 0 && <span style={{ color: 'var(--bad)' }}>✕ {r.summary.failed}</span>}{' '}
                        {r.summary.flaky > 0 && <span style={{ color: 'var(--warn)' }}>~ {r.summary.flaky}</span>}{' '}
                        {r.summary.skipped > 0 && <span className="faint">– {r.summary.skipped}</span>}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
