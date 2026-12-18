import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { api, ApiError, get, type Lang, type Status, type User, type TestState } from './api';
import { groupByCause } from './components/Failure';
import { RunBadge, ago, dur, runDuration, useToast } from './components/ui';
import { I18n, initialLang, LANG_NAMES, useT } from './i18n';
import { BugPage } from './pages/BugPage';
import { BugsPage } from './pages/BugsPage';
import { BonusesPage, GamesPage } from './pages/ConfigPage';
import { Dashboard } from './pages/Dashboard';
import { Login } from './pages/Login';
import { NewRunDialog } from './pages/NewRunDialog';
import { RunPage } from './pages/RunPage';
import { RunsPage } from './pages/RunsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SitesPage } from './pages/SitesPage';
import { TestsPage } from './pages/TestsPage';
import { TriagePage } from './pages/TriagePage';
import { UsersPage } from './pages/UsersPage';

export function App() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => get<User>('/auth/me'),
    retry: (n, e) => !(e instanceof ApiError && e.status === 401) && n < 2,
  });
  const [guestLang, setGuestLang] = useState<Lang>(initialLang());

  if (me.isLoading) return null;
  if (!me.data) {
    return (
      <I18n lang={guestLang}>
        <Login
          lang={guestLang}
          onLang={(l) => {
            localStorage.setItem('lang', l);
            setGuestLang(l);
          }}
        />
      </I18n>
    );
  }
  return (
    <I18n lang={me.data.lang}>
      <Shell user={me.data} />
    </I18n>
  );
}

const ADMIN_NAV: { to: string; ico: string; key: Parameters<ReturnType<typeof useT>>[0]; group?: 'navGroupConfig' }[] = [
  { to: '/', ico: '◧', key: 'navDashboard' },
  { to: '/bugs', ico: '⚑', key: 'navBugs' },
  { to: '/runs', ico: '▶', key: 'navRuns' },
  { to: '/triage', ico: '⚠', key: 'navTriage' },
  { to: '/tests', ico: '☰', key: 'navTests' },
  { to: '/sites', ico: '◎', key: 'navSites', group: 'navGroupConfig' },
  { to: '/games', ico: '♣', key: 'navGames' },
  { to: '/bonuses', ico: '%', key: 'navBonuses' },
  { to: '/settings', ico: '⚙', key: 'navSettings' },
  { to: '/users', ico: '👤', key: 'navUsers' },
];
const VIEWER_NAV = ADMIN_NAV.slice(0, 2);

function Shell({ user }: { user: User }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const admin = user.role === 'admin';
  const nav = admin ? ADMIN_NAV : VIEWER_NAV;
  const [newRun, setNewRun] = useState(false);

  const setLang = async (lang: Lang) => {
    try {
      await api('PUT', '/auth/me', { lang });
      localStorage.setItem('lang', lang);
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      toast.fail(e);
    }
  };
  const signOut = async () => {
    await api('POST', '/auth/logout').catch(() => {});
    qc.clear();
    navigate('/');
    qc.invalidateQueries({ queryKey: ['me'] });
  };

  const adminOnly = (el: ReactNode) => (admin ? el : <Navigate to="/" replace />);

  return (
    <>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">✓</span> {t('appName')}
        </div>
        <nav>
          {nav.map((n) => (
            <div key={n.to} style={{ display: 'contents' }}>
              {n.group && <div className="nav-group">{t(n.group)}</div>}
              <NavLink to={n.to} end={n.to === '/'}>
                <span className="ico">{n.ico}</span>
                {t(n.key)}
                {n.to === '/triage' && <TriageCount />}
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="user-box">
          <div>
            <b>{user.username}</b> · <span>{admin ? t('roleAdmin') : t('roleViewer')}</span>
          </div>
          <LangSwitch lang={user.lang} onChange={setLang} />
          <button className="side-link" onClick={signOut}>
            ⎋ {t('signOut')}
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="crumbs">
            <span className="mobile-only brand-mark" style={{ marginRight: 8 }}>
              ✓
            </span>
            <b>{t('appName')}</b>
          </div>
          <div className="topbar-right">
            {admin && <Activity />}
            {admin && (
              <button className="btn primary" onClick={() => setNewRun(true)}>
                ▶ <span className="hide-mobile">{t('newRun')}</span>
              </button>
            )}
            <span className="mobile-only">
              <LangSwitch lang={user.lang} onChange={setLang} light />
            </span>
            <button className="btn ghost sm mobile-only" onClick={signOut} title={t('signOut')}>
              ⎋
            </button>
          </div>
        </header>
        <main className="view">
          <Routes>
            <Route path="/" element={<Dashboard admin={admin} />} />
            <Route path="/bugs" element={<BugsPage admin={admin} />} />
            <Route path="/bugs/:id" element={<BugPage admin={admin} />} />
            <Route path="/runs" element={adminOnly(<RunsPage onNew={() => setNewRun(true)} />)} />
            <Route path="/runs/:id" element={adminOnly(<RunPage />)} />
            <Route path="/triage" element={adminOnly(<TriagePage />)} />
            <Route path="/tests" element={adminOnly(<TestsPage />)} />
            <Route path="/sites" element={adminOnly(<SitesPage />)} />
            <Route path="/games" element={adminOnly(<GamesPage />)} />
            <Route path="/bonuses" element={adminOnly(<BonusesPage />)} />
            <Route path="/settings" element={adminOnly(<SettingsPage />)} />
            <Route path="/users" element={adminOnly(<UsersPage me={user} />)} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <nav className="mobile-nav">
        {(admin ? ADMIN_NAV.filter((n) => ['/', '/bugs', '/runs', '/triage', '/settings'].includes(n.to)) : nav).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'}>
            <span className="ico">{n.ico}</span>
            {t(n.key)}
          </NavLink>
        ))}
      </nav>
      {newRun && <NewRunDialog onClose={() => setNewRun(false)} />}
    </>
  );
}

export function LangSwitch({ lang, onChange, light }: { lang: Lang; onChange: (l: Lang) => void; light?: boolean }) {
  return (
    <div className={`lang-switch${light ? ' light' : ''}`}>
      {(['ru', 'uk', 'en'] as Lang[]).map((l) => (
        <button key={l} className={l === lang ? 'active' : ''} onClick={() => onChange(l)}>
          {LANG_NAMES[l]}
        </button>
      ))}
    </div>
  );
}

function TriageCount() {
  const q = useQuery({ queryKey: ['tests-state'], queryFn: () => get<TestState[]>('/tests/state'), refetchInterval: 60_000 });
  // Causes, not checks: the same number the page shows.
  const n = groupByCause((q.data ?? []).filter((x) => x.status === 'failed' && !x.triage)).length;
  return n ? <span className="nav-count">{n}</span> : null;
}

/** What the runner is doing now. */
function Activity() {
  const t = useT();
  const q = useQuery({ queryKey: ['status'], queryFn: () => get<Status>('/status'), refetchInterval: 4000 });
  const s = q.data;
  if (!s) return null;
  if (s.active) {
    return (
      <div className="activity hide-mobile">
        <RunBadge status="running" /> <NavLink to={`/runs/${s.active.id}`}>{s.active.label}</NavLink>
        <span> · {dur(runDuration(s.active))}</span>
        {s.queued.length > 0 && <span> · {t('queuedN', { n: s.queued.length })}</span>}
      </div>
    );
  }
  if (!s.schedulerOn) return <div className="activity hide-mobile"><span className="badge st-flaky">{t('schedulerOff')}</span></div>;
  const next = s.schedules.filter((x) => x.next).sort((a, b) => a.next!.localeCompare(b.next!))[0];
  return next ? <div className="activity hide-mobile faint">{t('nextRunIn', { t: ago(next.next, t) })}</div> : null;
}
