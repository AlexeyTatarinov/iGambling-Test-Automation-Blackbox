import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, get, type Run, type Status } from '../api';
import { ErrorBox, Field, fmtTime, Loading, Switch, useConfirm, useToast } from '../components/ui';
import { useT } from '../i18n';

/** Earlier versions of a config file; restoring saves the old version as a new one. */
export function ConfigHistory({ name, onRestore }: { name: string; onRestore: (data: unknown) => void }) {
  const t = useT();
  const confirm = useConfirm();
  const history = useQuery({
    queryKey: ['config-history', name],
    queryFn: () => get<{ file: string; at: string; size: number }[]>(`/config/${name}/history`),
  });
  if (!history.data?.length) return null;
  return (
    <details className="card">
      <summary className="card-head" style={{ cursor: 'pointer' }}>
        <h2 style={{ margin: 0 }}>{t('versions')}</h2>
        <span className="faint small">{history.data.length}</span>
      </summary>
      <div>
        {history.data.slice(0, 20).map((h) => (
          <div key={h.file} className="list-item">
            <span className="grow">{fmtTime(h.at, t, true)}</span>
            <span className="faint small">{(h.size / 1024).toFixed(1)} KB</span>
            <button
              className="btn sm"
              onClick={async () => confirm(`${t('restore')}: ${fmtTime(h.at, t, true)}?`) && onRestore(await get(`/config/${name}/history/${encodeURIComponent(h.file)}`))}
            >
              {t('restore')}
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

function useDirtyGuard(dirty: boolean) {
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => dirty && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

// ---------- games ----------

interface Game {
  enabled?: boolean;
  provider: string;
  slug: string;
  section: string;
  demo: boolean;
  tapToStart?: [number, number];
  spin?: [number, number];
  loadSeconds?: number;
  realSpin?: boolean;
}

const pairText = (p?: number[]) => (p ? p.join(', ') : '');
function parsePair(s: string): [number, number] | undefined {
  const n = s.split(/[,;\s]+/).filter(Boolean).map(Number);
  return n.length === 2 && n.every((x) => !Number.isNaN(x)) ? [n[0], n[1]] : undefined;
}

export function GamesPage() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['config', 'games'], queryFn: () => get<Game[]>('/config/games') });
  const [rows, setRows] = useState<(Game & { tapText: string; spinText: string })[]>([]);
  const load = (games: Game[]) => setRows(games.map((g) => ({ ...g, tapText: pairText(g.tapToStart), spinText: pairText(g.spin) })));
  useEffect(() => {
    if (q.data) load(q.data);
  }, [q.data]);
  const collect = (): Game[] =>
    rows.map(({ tapText, spinText, ...g }) => {
      const out: Game = { enabled: g.enabled !== false, provider: g.provider.trim(), slug: g.slug.trim(), section: g.section, demo: g.demo };
      const tap = parsePair(tapText);
      const spin = parsePair(spinText);
      if (tap) out.tapToStart = tap;
      if (spin) out.spin = spin;
      if (g.loadSeconds) out.loadSeconds = g.loadSeconds;
      if (g.realSpin) out.realSpin = true;
      return out;
    });
  const dirty = !!q.data && JSON.stringify(collect()) !== JSON.stringify(q.data.map((g) => ({ ...g, enabled: g.enabled !== false })));
  useDirtyGuard(dirty);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;

  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = async (games = collect()) => {
    try {
      await api('PUT', '/config/games', games);
      toast.ok(t('saved'));
      qc.invalidateQueries({ queryKey: ['config', 'games'] });
      qc.invalidateQueries({ queryKey: ['config-history', 'games'] });
    } catch (e) {
      toast.fail(e);
    }
  };
  const check = async (g: Game) => {
    if (dirty) return toast.fail(t('saveFirst'));
    if (!g.demo) return toast.fail(t('noDemo'));
    const status = await get<Status>('/status');
    const run = await api<Run>('POST', '/runs', {
      projects: status.sites.map((s) => `${s.id}:public`),
      targets: ['tests/public/games-demo.spec.ts'],
      grep: g.slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      label: `${t('checkGame')}: ${g.provider}`,
    });
    navigate(`/runs/${run.id}`);
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{t('navGames')}</h1>
          <div className="muted">{t('gamesHint')}</div>
        </div>
        <button
          className="btn"
          onClick={() => setRows([...rows, { enabled: true, provider: '', slug: '', section: 'slots', demo: true, tapText: '0.5, 0.5', spinText: '' }])}
        >
          + {t('addGame')}
        </button>
      </div>
      <div className="notice">{t('gamesNotice')}</div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="tbl">
          <thead>
            <tr>
              <th />
              <th>{t('provider')}</th>
              <th>{t('slug')}</th>
              <th>{t('section')}</th>
              <th>{t('demo')}</th>
              <th>{t('tapToStart')}</th>
              <th>{t('spin')}</th>
              <th>{t('loadSeconds')}</th>
              <th>{t('realSpin')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((g, i) => (
              <tr key={i}>
                <td>
                  <Switch checked={g.enabled !== false} onChange={(v) => set(i, { enabled: v })} />
                </td>
                <td>
                  <input value={g.provider} onChange={(e) => set(i, { provider: e.target.value })} style={{ minWidth: 120 }} />
                </td>
                <td>
                  <input className="mono" value={g.slug} onChange={(e) => set(i, { slug: e.target.value })} style={{ minWidth: 220 }} />
                </td>
                <td>
                  <select value={g.section} onChange={(e) => set(i, { section: e.target.value })} style={{ minWidth: 130 }}>
                    {['slots', 'live-casino', 'instant-games'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input type="checkbox" checked={g.demo} onChange={(e) => set(i, { demo: e.target.checked })} />
                </td>
                <td>
                  <input value={g.tapText} onChange={(e) => set(i, { tapText: e.target.value })} placeholder="0.5, 0.5" style={{ width: 90 }} />
                </td>
                <td>
                  <input value={g.spinText} onChange={(e) => set(i, { spinText: e.target.value })} placeholder="—" style={{ width: 90 }} />
                </td>
                <td>
                  <input
                    type="number"
                    value={g.loadSeconds ?? ''}
                    onChange={(e) => set(i, { loadSeconds: Number(e.target.value) || undefined })}
                    placeholder="25"
                    style={{ width: 70 }}
                  />
                </td>
                <td>
                  <input type="checkbox" checked={!!g.realSpin} onChange={(e) => set(i, { realSpin: e.target.checked })} />
                </td>
                <td className="nowrap">
                  <button className="btn sm" onClick={() => check(g)}>
                    ▶ {t('checkGame')}
                  </button>{' '}
                  <button className="btn sm ghost danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SaveBar dirty={dirty} onCancel={() => load(q.data!)} onSave={() => save()} />
      <ConfigHistory name="games" onRestore={(old) => save(old as Game[])} />
    </div>
  );
}

function SaveBar({ dirty, onCancel, onSave }: { dirty: boolean; onCancel: () => void; onSave: () => void }) {
  const t = useT();
  return (
    <div className="sticky-save">
      {dirty && (
        <span className="row muted small">
          <i className="dirty-dot" /> {t('unsaved')}
        </span>
      )}
      <button className="btn" disabled={!dirty} onClick={onCancel}>
        {t('cancel')}
      </button>
      <button className="btn primary" disabled={!dirty} onClick={onSave}>
        {t('save')}
      </button>
    </div>
  );
}

// ---------- bonus rules ----------

const CURRENCIES = ['COP', 'ARS', 'BRL', 'MXN', 'CLP'];
const CONTRIB = ['slots', 'instant', 'live', 'sports'] as const;

interface Rule {
  id: string;
  description: string;
  matchPercent: number;
  maxBonus: Record<string, number>;
  minDeposit: Record<string, number>;
  maxBet?: Record<string, number>;
  wager: { multiplier: number; base: 'bonus' | 'deposit+bonus' };
  contribution: Partial<Record<(typeof CONTRIB)[number], number>>;
  expiresInHours?: number;
}

export function BonusesPage() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ['config', 'bonus-rules'], queryFn: () => get<Rule[]>('/config/bonus-rules') });
  const [rules, setRules] = useState<Rule[]>([]);
  const [sel, setSel] = useState(0);
  useEffect(() => {
    if (q.data) setRules(structuredClone(q.data));
  }, [q.data]);
  const dirty = !!q.data && JSON.stringify(rules) !== JSON.stringify(q.data);
  useDirtyGuard(dirty);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;

  const i = Math.min(sel, Math.max(0, rules.length - 1));
  const r = rules[i];
  const set = (patch: Partial<Rule>) => setRules(rules.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setMoney = (field: 'minDeposit' | 'maxBonus' | 'maxBet', cur: string, v: string) => {
    const map = { ...(r[field] ?? {}) };
    if (v === '') delete map[cur];
    else map[cur] = Number(v);
    set({ [field]: map });
  };
  const save = async (next = rules) => {
    try {
      const clean = next.map((x) => {
        const y = { ...x };
        if (y.maxBet && !Object.keys(y.maxBet).length) delete y.maxBet;
        if (!y.expiresInHours) delete y.expiresInHours;
        return y;
      });
      await api('PUT', '/config/bonus-rules', clean);
      toast.ok(t('saved'));
      qc.invalidateQueries({ queryKey: ['config', 'bonus-rules'] });
      qc.invalidateQueries({ queryKey: ['config-history', 'bonus-rules'] });
    } catch (e) {
      toast.fail(e);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{t('navBonuses')}</h1>
          <div className="muted">{t('bonusesHint')}</div>
        </div>
        <button
          className="btn"
          onClick={() => {
            setRules([
              ...rules,
              { id: `rule-${rules.length + 1}`, description: '', matchPercent: 100, maxBonus: {}, minDeposit: {}, wager: { multiplier: 35, base: 'bonus' }, contribution: { slots: 100 } },
            ]);
            setSel(rules.length);
          }}
        >
          + {t('newRule')}
        </button>
      </div>
      {rules.some((x) => x.id.startsWith('EXAMPLE')) && <div className="notice warn">{t('exampleRules')}</div>}
      <div className="grid bonus-grid">
        <div className="card">
          {!rules.length && <div className="empty">{t('noRules')}</div>}
          {rules.map((x, j) => (
            <div key={j} className="list-item" style={{ cursor: 'pointer', background: j === i ? 'var(--accent-soft)' : undefined }} onClick={() => setSel(j)}>
              <div className="grow">
                <b>{x.id || '—'}</b>
                <div className="muted small">
                  {x.matchPercent}% · x{x.wager?.multiplier}
                </div>
              </div>
            </div>
          ))}
        </div>
        {r && (
          <div className="stack">
            <div className="card">
              <div className="card-head">
                <h2>{r.id}</h2>
                <button
                  className="btn sm ghost danger"
                  onClick={() => {
                    if (!confirm()) return;
                    setRules(rules.filter((_, j) => j !== i));
                    setSel(0);
                  }}
                >
                  {t('deleteRule')}
                </button>
              </div>
              <div className="card-body stack">
                <div className="form-grid">
                  <Field label="ID">
                    <input value={r.id} onChange={(e) => set({ id: e.target.value })} />
                  </Field>
                  <Field label={t('description')}>
                    <input value={r.description} onChange={(e) => set({ description: e.target.value })} />
                  </Field>
                  <Field label={t('matchPercent')}>
                    <input type="number" value={r.matchPercent} onChange={(e) => set({ matchPercent: Number(e.target.value) })} />
                  </Field>
                  <Field label={t('wagerMultiplier')}>
                    <input type="number" value={r.wager.multiplier} onChange={(e) => set({ wager: { ...r.wager, multiplier: Number(e.target.value) } })} />
                  </Field>
                  <Field label={t('wagerBase')}>
                    <select value={r.wager.base} onChange={(e) => set({ wager: { ...r.wager, base: e.target.value as Rule['wager']['base'] } })}>
                      <option value="bonus">{t('wagerBonus')}</option>
                      <option value="deposit+bonus">{t('wagerDepositBonus')}</option>
                    </select>
                  </Field>
                  <Field label={t('expiresInHours')}>
                    <input type="number" value={r.expiresInHours ?? ''} onChange={(e) => set({ expiresInHours: Number(e.target.value) || undefined })} />
                  </Field>
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <h3>{t('amountsByCurrency')}</h3>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>{t('currency')}</th>
                        <th className="num">{t('minDeposit')}</th>
                        <th className="num">{t('maxBonus')}</th>
                        <th className="num">{t('maxBet')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {CURRENCIES.map((c) => (
                        <tr key={c}>
                          <td>
                            <b>{c}</b>
                          </td>
                          {(['minDeposit', 'maxBonus', 'maxBet'] as const).map((f) => (
                            <td key={f}>
                              <input type="number" value={r[f]?.[c] ?? ''} onChange={(e) => setMoney(f, c, e.target.value)} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h3>{t('contribution')}</h3>
                  <div className="form-grid">
                    {CONTRIB.map((k) => (
                      <Field key={k} label={t(`c_${k}`)}>
                        <input
                          type="number"
                          value={r.contribution?.[k] ?? ''}
                          placeholder="0"
                          onChange={(e) => {
                            const c = { ...r.contribution };
                            if (e.target.value === '') delete c[k];
                            else c[k] = Number(e.target.value);
                            set({ contribution: c });
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <BonusPreview rule={r} />
          </div>
        )}
      </div>
      <SaveBar dirty={dirty} onCancel={() => setRules(structuredClone(q.data!))} onSave={() => save()} />
      <ConfigHistory name="bonus-rules" onRestore={(old) => save(old as Rule[])} />
    </div>
  );
}

function BonusPreview({ rule }: { rule: Rule }) {
  const t = useT();
  const [cur, setCur] = useState(CURRENCIES[0]);
  const [dep, setDep] = useState('');
  const [rows, setRows] = useState<{ deposit: number; eligible: boolean; bonus: number; wagerRequirement: number; reason?: string }[] | null>(null);
  const [error, setError] = useState('');
  const calc = async () => {
    try {
      setError('');
      setRows(await api('POST', '/bonus/preview', { rule, currency: cur, deposits: Number(dep) ? [Number(dep)] : [] }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const money = (n: number) => n.toLocaleString(t.locale, { maximumFractionDigits: 2 });
  return (
    <div className="card">
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2>{t('expectedCredit')}</h2>
        <div className="row">
          <select value={cur} onChange={(e) => setCur(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input type="number" value={dep} onChange={(e) => setDep(e.target.value)} placeholder={t('ownDeposit')} style={{ width: 140 }} />
          <button className="btn sm" onClick={calc}>
            {t('calculate')}
          </button>
        </div>
      </div>
      <div className="card-body" style={{ overflowX: 'auto' }}>
        {error && <span style={{ color: 'var(--bad)' }}>{error}</span>}
        {!rows && !error && <span className="muted">{t('previewHint')}</span>}
        {rows && (
          <table className="tbl">
            <thead>
              <tr>
                <th className="num">
                  {t('deposit')}, {cur}
                </th>
                <th>{t('eligible')}</th>
                <th className="num">{t('bonus')}</th>
                <th className="num">{t('wager')}</th>
                <th>{t('why')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.deposit} style={x.deposit === Number(dep) ? { background: 'var(--accent-soft)' } : undefined}>
                  <td className="num">{money(x.deposit)}</td>
                  <td>{x.eligible ? <span className="badge st-passed">{t('yes')}</span> : <span className="badge st-skipped">{t('no')}</span>}</td>
                  <td className="num">{money(x.bonus)}</td>
                  <td className="num">{money(x.wagerRequirement)}</td>
                  <td className="muted small">{x.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
