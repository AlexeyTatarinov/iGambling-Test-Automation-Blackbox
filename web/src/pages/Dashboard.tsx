import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { get, type Bug, type Dashboard as Data } from '../api';
import { BugHeatmap, DailyChart } from '../components/charts';
import { BugBadge, ErrorBox, fmtTime, Loading, SevBadge } from '../components/ui';
import { useT } from '../i18n';

const SEV_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };
const STATUS_ORDER = { reopened: 0, open: 1, fixed: 2, closed: 3 };
export const sortBugs = (a: Bug, b: Bug) =>
  STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || b.id - a.id;

export function ReportButtons() {
  const t = useT();
  return (
    <div className="row">
      <a className="btn" href={`/api/reports/bugs.pdf?lang=${t.lang}`}>
        ⤓ {t('reportPdf')}
      </a>
      <a className="btn" href={`/api/reports/bugs.xlsx?lang=${t.lang}`}>
        ⤓ {t('reportExcel')}
      </a>
    </div>
  );
}

export function Dashboard({ admin }: { admin: boolean }) {
  const t = useT();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ['dashboard', days], queryFn: () => get<Data>(`/dashboard?days=${days}`), refetchInterval: 60_000 });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  const active = d.bugs.filter((b) => b.status !== 'closed');
  const count = (s: Bug['status']) => active.filter((b) => b.status === s).length;
  const checks = d.days.reduce((a, x) => a + x.runs, 0);
  const lastRun = d.runs[0];
  const hot = [...active].filter((b) => b.status !== 'fixed').sort(sortBugs);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{t('dashTitle')}</h1>
          <div className="muted">{t('dashSubtitle')}</div>
        </div>
        <ReportButtons />
      </div>

      <div className="grid kpis">
        <Kpi label={t('kpiOpen')} value={count('open')} color="var(--bad)" />
        <Kpi label={t('kpiReopened')} value={count('reopened')} color="var(--warn)" />
        <Kpi label={t('kpiFixed')} value={count('fixed')} color="var(--ok)" />
        <Kpi label={t('kpiChecks', { n: days })} value={checks} sub={lastRun ? `${t('lastCheck')}: ${fmtTime(lastRun.at, t)}` : undefined} />
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{t('chartTitle')}</h2>
          <div className="seg">
            {[7, 30, 90].map((n) => (
              <button key={n} className={days === n ? 'active' : ''} onClick={() => setDays(n)}>
                {t(`days${n}` as 'days7')}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body">
          <DailyChart days={d.days} />
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <h2>{t('bugs')}</h2>
            <Link to="/bugs">{t('allBugs')} →</Link>
          </div>
          {hot.length ? <BugList bugs={hot.slice(0, 8)} compact /> : <div className="empty">{t('noBugs')}</div>}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>{t('latestChecks')}</h2>
          </div>
          <div>
            {d.runs.slice(0, 8).map((r) => {
              const inner = (
                <>
                  <span className="grow">
                    <b>{r.label}</b>
                    <div className="faint small">{fmtTime(r.at, t)}</div>
                  </span>
                  <span className={`badge ${r.bugs ? 'status-open' : 'status-fixed'}`}>{t('bugsFound', { n: r.bugs })}</span>
                </>
              );
              return admin ? (
                <Link key={r.id} to={`/runs/${r.id}`} className="list-item">
                  {inner}
                </Link>
              ) : (
                <div key={r.id} className="list-item">
                  {inner}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {active.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>{t('heatTitle')}</h2>
          </div>
          <div className="card-body">
            <p className="faint small" style={{ marginTop: 0 }}>
              {t('heatHint')}
            </p>
            <BugHeatmap bugs={[...active].sort(sortBugs)} />
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, color, sub }: { label: string; value: number; color?: string; sub?: string }) {
  return (
    <div className="card kpi">
      <div className="label">{label}</div>
      <div className="value" style={{ color }}>
        {value}
      </div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function BugList({ bugs, compact }: { bugs: Bug[]; compact?: boolean }) {
  const t = useT();
  return (
    <div>
      {bugs.map((b) => (
        <Link key={b.id} to={`/bugs/${b.id}`} className="bug-row" style={compact ? { gridTemplateColumns: '1fr auto' } : undefined}>
          {!compact && <SevBadge severity={b.severity} />}
          <span style={{ minWidth: 0 }}>
            <b>
              #{b.id} {b.title}
            </b>
            <div className="faint small">
              {t('lastSeen')}: {fmtTime(b.lastSeen, t)}
              {b.regressions > 0 && <> · ↺ {t('regressions')} {t('timesN', { n: b.regressions })}</>}
            </div>
          </span>
          <span>
            <BugBadge status={b.status} />
          </span>
          {!compact && <span className="faint small hide-mobile">{fmtTime(b.firstSeen, t)}</span>}
          {!compact && <span className="faint small hide-mobile">{b.testIds.length} ✓</span>}
        </Link>
      ))}
    </div>
  );
}
