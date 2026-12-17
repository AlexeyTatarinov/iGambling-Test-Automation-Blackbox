import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { get, type Bug, type Dashboard } from '../api';
import { ErrorBox, Loading } from '../components/ui';
import { useT } from '../i18n';
import { BugList, ReportButtons, sortBugs } from './Dashboard';

export function BugsPage({ admin }: { admin: boolean }) {
  const t = useT();
  const [filter, setFilter] = useState<Bug['status'] | 'all'>('all');
  const [query, setQuery] = useState('');
  const q = useQuery({ queryKey: ['dashboard', 30], queryFn: () => get<Dashboard>('/dashboard?days=30') });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const all = q.data!.bugs;
  const statuses: Bug['status'][] = admin ? ['open', 'reopened', 'fixed', 'closed'] : ['open', 'reopened', 'fixed'];
  const shown = all
    .filter((b) => (filter === 'all' ? b.status !== 'closed' : b.status === filter))
    .filter((b) => !query || `${b.id} ${b.title} ${b.description}`.toLowerCase().includes(query.toLowerCase()))
    .sort(sortBugs);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('bugs')}</h1>
        <ReportButtons />
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div className="seg">
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
            {t('all')} <span className="n">{all.filter((b) => b.status !== 'closed').length}</span>
          </button>
          {statuses.map((s) => (
            <button key={s} className={filter === s ? 'active' : ''} onClick={() => setFilter(s)}>
              {t(`st_${s}`)} <span className="n">{all.filter((b) => b.status === s).length}</span>
            </button>
          ))}
        </div>
        <input placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} style={{ maxWidth: 260 }} />
      </div>
      <div className="card">{shown.length ? <BugList bugs={shown} /> : <div className="empty">{t('noBugs')}</div>}</div>
    </div>
  );
}
