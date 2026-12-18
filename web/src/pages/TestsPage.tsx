import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, get, type Run, type TestState } from '../api';
import { ErrorBox, Field, lines, Loading, Modal, Switch, TestBadge, useConfirm, useToast } from '../components/ui';
import { useT } from '../i18n';

interface CatalogTest {
  key: string;
  file: string;
  line: number;
  title: string;
  projects: string[];
  kind: string;
}

interface CustomCheck {
  id: string;
  name: string;
  enabled: boolean;
  auth: boolean;
  sites: string[];
  langs: string[];
  path: string;
  expectStatus?: number;
  mustContain: string[];
  mustNotContain: string[];
  visibleSelectors: string[];
  noErrors: boolean;
  maxLoadSeconds?: number;
  note?: string;
}

interface Settings {
  disabledTests: string[];
  [k: string]: unknown;
}

export function TestsPage() {
  const t = useT();
  const [tab, setTab] = useState<'catalog' | 'checks'>('catalog');
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('testsTitle')}</h1>
      </div>
      <div className="tabs">
        <button className={`tab${tab === 'catalog' ? ' active' : ''}`} onClick={() => setTab('catalog')}>
          {t('catalog')}
        </button>
        <button className={`tab${tab === 'checks' ? ' active' : ''}`} onClick={() => setTab('checks')}>
          {t('customChecks')}
        </button>
      </div>
      {tab === 'catalog' ? <Catalog /> : <Checks />}
    </div>
  );
}

function Catalog() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const cat = useQuery({ queryKey: ['catalog'], queryFn: () => get<{ tests: CatalogTest[]; error?: string }>('/catalog') });
  const settings = useQuery({ queryKey: ['config', 'settings'], queryFn: () => get<Settings>('/config/settings') });
  const states = useQuery({ queryKey: ['tests-state'], queryFn: () => get<TestState[]>('/tests/state') });
  if (cat.isLoading || settings.isLoading) return <Loading />;
  if (cat.error) return <ErrorBox error={cat.error} />;

  const tests = cat.data!.tests;
  const disabled = new Set(settings.data?.disabledTests ?? []);
  const shown = tests.filter((x) => (kind === 'all' || x.kind === kind) && x.title.toLowerCase().includes(query.toLowerCase()));
  const files = [...new Set(shown.map((x) => x.file))].sort();
  const lastStatus = (key: string) => {
    const s = (states.data ?? []).filter((x) => x.key === key);
    return (['failed', 'flaky', 'passed', 'skipped'] as const).find((st) => s.some((x) => x.status === st));
  };

  const toggle = async (key: string, on: boolean) => {
    const s = await get<Settings>('/config/settings');
    const set = new Set(s.disabledTests);
    on ? set.delete(key) : set.add(key);
    try {
      await api('PUT', '/config/settings', { ...s, disabledTests: [...set] });
      qc.invalidateQueries({ queryKey: ['config', 'settings'] });
    } catch (e) {
      toast.fail(e);
    }
  };
  const runOne = async (x: CatalogTest) => {
    const run = await api<Run>('POST', '/runs', {
      projects: x.projects.filter((p) => !p.endsWith(':setup')),
      targets: [`${x.file}:${x.line}`],
      label: `${t('runThis')}: ${x.title.slice(0, 60)}`,
    });
    navigate(`/runs/${run.id}`);
  };

  return (
    <>
      {cat.data!.error && (
        <div className="notice bad">
          <pre>{cat.data!.error}</pre>
        </div>
      )}
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="seg">
          {['all', 'public', 'games', 'auth', 'unit'].map((k) => (
            <button key={k} className={kind === k ? 'active' : ''} onClick={() => setKind(k)}>
              {k === 'all' ? t('all') : t(`kind_${k}` as 'kind_public')}
              <span className="n">{tests.filter((x) => k === 'all' || x.kind === k).length}</span>
            </button>
          ))}
        </div>
        <div className="row">
          <input placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} style={{ maxWidth: 260 }} />
          <button className="btn" onClick={() => get('/catalog?refresh=1').then(() => qc.invalidateQueries({ queryKey: ['catalog'] }))}>
            ↻
          </button>
        </div>
      </div>
      <div className="card">
        {files.map((f) => {
          const list = shown.filter((x) => x.file === f);
          return (
            <div key={f} className="file-group">
              <div className="file-head">
                <span>{f}</span>
                <span>{list.length}</span>
              </div>
              {list.map((x) => {
                const on = !disabled.has(x.key);
                const st = lastStatus(x.key);
                return (
                  <div key={x.key} className={`test-row${on ? '' : ' off'}`}>
                    <div>{x.kind !== 'setup' && <Switch checked={on} onChange={(v) => toggle(x.key, v)} label={t('enabled')} />}</div>
                    <div className="t-title">{x.title}</div>
                    <div>
                      {[...new Set(x.projects.map((p) => p.split(':')[0]))].map((s) => (
                        <span key={s} className="tag">
                          {s}
                        </span>
                      ))}
                    </div>
                    <div>{st ? <TestBadge status={st} /> : <span className="faint small">—</span>}</div>
                    <div className="right">
                      <button className="btn sm" disabled={!on} onClick={() => runOne(x)}>
                        ▶ {t('runThis')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}

const blank = (): CustomCheck => ({
  id: `check-${Date.now().toString(36)}`,
  name: '',
  enabled: true,
  auth: false,
  sites: [],
  langs: [],
  path: '',
  mustContain: [],
  mustNotContain: ['undefined', 'NaN', '{{'],
  visibleSelectors: [],
  noErrors: true,
});

function Checks() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const checks = useQuery({ queryKey: ['config', 'checks'], queryFn: () => get<CustomCheck[]>('/config/checks') });
  const sites = useQuery({ queryKey: ['config', 'sites'], queryFn: () => get<{ sites: { id: string; languages: string[] }[] }>('/config/sites') });
  const [editing, setEditing] = useState<CustomCheck | null>(null);
  if (checks.isLoading) return <Loading />;
  if (checks.error) return <ErrorBox error={checks.error} />;
  const list = checks.data!;

  const save = async (next: CustomCheck[]) => {
    try {
      await api('PUT', '/config/checks', next);
      qc.invalidateQueries({ queryKey: ['config', 'checks'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      toast.ok(t('saved'));
      return true;
    } catch (e) {
      toast.fail(e);
      return false;
    }
  };

  return (
    <>
      <div className="row">
        <button className="btn primary" onClick={() => setEditing(blank())}>
          + {t('newCheck')}
        </button>
      </div>
      <div className="card">
        {!list.length && <div className="empty">—</div>}
        {list.map((c) => (
          <div key={c.id} className="list-item">
            <Switch checked={c.enabled} onChange={(v) => save(list.map((x) => (x.id === c.id ? { ...x, enabled: v } : x)))} />
            <span className="grow">
              <b>{c.name}</b>
              <div className="faint small mono">
                {c.path || '/'} {c.auth && `· ${t('checkAuth')}`} · {c.sites.join(', ') || t('allSites')} · {c.langs.join(', ') || t('allLanguages')}
              </div>
            </span>
            <button className="btn sm" onClick={() => setEditing(c)}>
              {t('edit')}
            </button>
            <button className="btn sm ghost danger" onClick={() => confirm() && save(list.filter((x) => x.id !== c.id))}>
              {t('delete')}
            </button>
          </div>
        ))}
      </div>
      {editing && (
        <CheckEditor
          check={editing}
          sites={sites.data?.sites ?? []}
          onClose={() => setEditing(null)}
          onSave={async (c) => {
            const exists = list.some((x) => x.id === c.id);
            if (await save(exists ? list.map((x) => (x.id === c.id ? c : x)) : [...list, c])) setEditing(null);
          }}
        />
      )}
    </>
  );
}

function CheckEditor({
  check,
  sites,
  onClose,
  onSave,
}: {
  check: CustomCheck;
  sites: { id: string; languages: string[] }[];
  onClose: () => void;
  onSave: (c: CustomCheck) => void;
}) {
  const t = useT();
  const [c, setC] = useState(check);
  const [text, setText] = useState({
    mustContain: check.mustContain.join('\n'),
    mustNotContain: check.mustNotContain.join('\n'),
    visibleSelectors: check.visibleSelectors.join('\n'),
  });
  const set = (patch: Partial<CustomCheck>) => setC({ ...c, ...patch });
  const langs = [...new Set(sites.flatMap((s) => s.languages))];
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const num = (v: string) => (v.trim() ? Number(v) : undefined);

  return (
    <Modal
      wide
      title={c.name || t('newCheck')}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button
            className="btn primary"
            disabled={!c.name.trim()}
            onClick={() =>
              onSave({
                ...c,
                mustContain: lines(text.mustContain),
                mustNotContain: lines(text.mustNotContain),
                visibleSelectors: lines(text.visibleSelectors),
              })
            }
          >
            {t('save')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t('checkName')}>
          <input value={c.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
        </Field>
        <Field label={t('checkPath')}>
          <input value={c.path} onChange={(e) => set({ path: e.target.value })} placeholder="/promo" className="mono" />
        </Field>
        <Field label={t('sites')}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {sites.map((s) => (
              <label key={s.id} className="check">
                <input type="checkbox" checked={c.sites.includes(s.id)} onChange={() => set({ sites: toggle(c.sites, s.id) })} /> {s.id}
              </label>
            ))}
            <span className="faint small">{!c.sites.length && t('allSites')}</span>
          </div>
        </Field>
        <Field label={t('languages')}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {langs.map((l) => (
              <label key={l} className="check">
                <input type="checkbox" checked={c.langs.includes(l)} onChange={() => set({ langs: toggle(c.langs, l) })} /> {l}
              </label>
            ))}
            <span className="faint small">{!c.langs.length && t('allLanguages')}</span>
          </div>
        </Field>
        <Field label={t('mustContain')}>
          <textarea rows={4} value={text.mustContain} onChange={(e) => setText({ ...text, mustContain: e.target.value })} />
        </Field>
        <Field label={t('mustNotContain')}>
          <textarea rows={4} value={text.mustNotContain} onChange={(e) => setText({ ...text, mustNotContain: e.target.value })} />
        </Field>
        <Field label={t('visibleSelectors')}>
          <textarea rows={3} className="mono" value={text.visibleSelectors} onChange={(e) => setText({ ...text, visibleSelectors: e.target.value })} />
        </Field>
        <div className="stack">
          <label className="check">
            <Switch checked={c.auth} onChange={(v) => set({ auth: v })} /> {t('checkAuth')}
          </label>
          <label className="check">
            <Switch checked={c.noErrors} onChange={(v) => set({ noErrors: v })} /> {t('noErrors')}
          </label>
          <div className="row">
            <Field label={t('expectStatus')}>
              <input type="number" value={c.expectStatus ?? ''} onChange={(e) => set({ expectStatus: num(e.target.value) })} placeholder="200" />
            </Field>
            <Field label={t('maxLoad')}>
              <input type="number" value={c.maxLoadSeconds ?? ''} onChange={(e) => set({ maxLoadSeconds: num(e.target.value) })} placeholder="10" />
            </Field>
          </div>
        </div>
      </div>
    </Modal>
  );
}
