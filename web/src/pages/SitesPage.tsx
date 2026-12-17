import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, get } from '../api';
import { ErrorBox, Field, lines, Loading, Modal, Switch, useToast } from '../components/ui';
import { useT } from '../i18n';
import { ConfigHistory } from './ConfigPage';

const GEOS = {
  BR: ['BRL', 'pt-BR', 'America/Sao_Paulo'],
  AR: ['ARS', 'es-AR', 'America/Argentina/Buenos_Aires'],
  CO: ['COP', 'es-CO', 'America/Bogota'],
  MX: ['MXN', 'es-MX', 'America/Mexico_City'],
  CL: ['CLP', 'es-CL', 'America/Santiago'],
} as const;
type Geo = keyof typeof GEOS;
const LANGS = ['es', 'pt', 'en'];

interface SiteEntry {
  id: string;
  brand: string;
  baseUrl: string;
  mirrors: string[];
  geo: Geo;
  currency: string;
  languages: string[];
  defaultLanguage: string;
  locale: string;
  timezoneId: string;
  proxyEnv: string;
  viewport: { width: number; height: number };
  routes: string[];
  ignoredProblems: string[];
  textAllowlist: string[];
  disabledGames?: string[];
  enabled?: boolean;
}
interface SiteFile {
  common: { ignoredProblems: string[]; textAllowlist: string[] };
  sites: SiteEntry[];
}

export function SitesPage() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const file = useQuery({ queryKey: ['config', 'sites'], queryFn: () => get<SiteFile>('/config/sites') });
  const games = useQuery({ queryKey: ['config', 'games'], queryFn: () => get<{ provider: string; slug: string }[]>('/config/games') });
  const env = useQuery({ queryKey: ['env'], queryFn: () => get<{ key: string; set: boolean }[]>('/env') });
  const [editing, setEditing] = useState<{ index: number | null; site: SiteEntry } | null>(null);
  const [common, setCommon] = useState({ ign: '', allow: '' });
  useEffect(() => {
    if (file.data) setCommon({ ign: file.data.common.ignoredProblems.join('\n'), allow: file.data.common.textAllowlist.join('\n') });
  }, [file.data]);

  if (file.isLoading) return <Loading />;
  if (file.error) return <ErrorBox error={file.error} />;
  const data = file.data!;
  const proxySet = (k: string) => env.data?.find((e) => e.key === k)?.set;

  const save = async (next: SiteFile) => {
    try {
      await api('PUT', '/config/sites', next);
      toast.ok(t('saved'));
      for (const k of [['config', 'sites'], ['config-history', 'sites'], ['status'], ['env']]) qc.invalidateQueries({ queryKey: k });
      return true;
    } catch (e) {
      toast.fail(e);
      return false;
    }
  };
  const fresh = (): SiteEntry => ({
    id: '',
    brand: data.sites[0]?.brand ?? '',
    baseUrl: '',
    mirrors: [],
    geo: 'AR',
    currency: 'ARS',
    languages: ['es', 'en', 'pt'],
    defaultLanguage: 'es',
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    proxyEnv: 'PROXY_AR',
    viewport: { width: 800, height: 860 },
    routes: data.sites[0]?.routes ?? [''],
    ignoredProblems: [],
    textAllowlist: [],
    disabledGames: [],
  });

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{t('navSites')}</h1>
          <div className="muted">{t('sitesHint')}</div>
        </div>
        <button className="btn primary" onClick={() => setEditing({ index: null, site: fresh() })}>
          + {t('addSite')}
        </button>
      </div>
      <div className="card">
        {!data.sites.length && <div className="empty">{t('noSites')}</div>}
        {data.sites.map((s, i) => (
          <div key={s.id} className="list-item" style={{ flexWrap: 'wrap' }}>
            <Switch
              checked={s.enabled !== false}
              onChange={(v) => save({ ...data, sites: data.sites.map((x, j) => (j === i ? { ...x, enabled: v } : x)) })}
            />
            <div className="grow" style={{ minWidth: 220 }}>
              <div>
                <b>{s.id}</b>{' '}
                <a href={s.baseUrl} target="_blank" rel="noreferrer" className="small">
                  {s.baseUrl}
                </a>
              </div>
              <div className="small" style={{ marginTop: 4 }}>
                <span className="tag">{s.geo}</span>
                <span className="tag">{s.currency}</span>
                <span className="tag">{s.languages.join(', ')}</span>
                <span className="tag">{t('mirrorsN', { n: s.mirrors.length })}</span>
                <span className="tag">{t('pagesN', { n: s.routes.length })}</span>
                {proxySet(s.proxyEnv) ? <span className="tag">{s.proxyEnv}</span> : <span className="badge st-flaky">{t('noProxy', { key: s.proxyEnv })}</span>}
              </div>
            </div>
            <button className="btn sm" onClick={() => setEditing({ index: i, site: s })}>
              {t('edit')}
            </button>
            <button className="btn sm" onClick={() => setEditing({ index: null, site: { ...structuredClone(s), id: `${s.id}-copy` } })}>
              {t('copy')}
            </button>
            <button
              className="btn sm ghost danger"
              onClick={() => window.confirm(t('siteDeleteConfirm', { id: s.id })) && save({ ...data, sites: data.sites.filter((_, j) => j !== i) })}
            >
              {t('delete')}
            </button>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{t('commonRules')}</h2>
          <button
            className="btn sm"
            onClick={() => save({ ...data, common: { ignoredProblems: lines(common.ign), textAllowlist: lines(common.allow) } })}
          >
            {t('save')}
          </button>
        </div>
        <div className="card-body form-grid">
          <Field label={t('ignoredProblems')} hint={t('ignoredHint')}>
            <textarea className="mono" rows={6} value={common.ign} onChange={(e) => setCommon({ ...common, ign: e.target.value })} />
          </Field>
          <Field label={t('textAllowlist')} hint={t('allowHint')}>
            <textarea className="mono" rows={6} value={common.allow} onChange={(e) => setCommon({ ...common, allow: e.target.value })} />
          </Field>
        </div>
      </div>

      <ConfigHistory name="sites" onRestore={(old) => save(old as SiteFile)} />

      {editing && (
        <SiteEditor
          site={editing.site}
          isNew={editing.index == null}
          games={games.data ?? []}
          onClose={() => setEditing(null)}
          onSave={async (site) => {
            const sites =
              editing.index == null ? [...data.sites, { ...site, enabled: true }] : data.sites.map((x, j) => (j === editing.index ? site : x));
            if (await save({ ...data, sites })) setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function SiteEditor({
  site,
  isNew,
  games,
  onClose,
  onSave,
}: {
  site: SiteEntry;
  isNew: boolean;
  games: { provider: string; slug: string }[];
  onClose: () => void;
  onSave: (s: SiteEntry) => void;
}) {
  const t = useT();
  const [s, setS] = useState(site);
  const [text, setText] = useState({
    mirrors: site.mirrors.join('\n'),
    routes: site.routes.map((r) => r || '/').join('\n'),
    ignored: site.ignoredProblems.join('\n'),
    allow: site.textAllowlist.join('\n'),
  });
  const set = (patch: Partial<SiteEntry>) => setS({ ...s, ...patch });
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const setGeo = (geo: Geo) => {
    const [currency, locale, timezoneId] = GEOS[geo];
    set({ geo, currency, locale, timezoneId, proxyEnv: `PROXY_${geo}` });
  };
  const submit = () =>
    onSave({
      ...s,
      id: s.id.trim(),
      baseUrl: s.baseUrl.trim().replace(/\/$/, ''),
      currency: s.currency.trim().toUpperCase(),
      mirrors: lines(text.mirrors).map((u) => u.replace(/\/$/, '')),
      routes: lines(text.routes).map((r) => (r === '/' ? '' : r.startsWith('/') ? r : `/${r}`)),
      ignoredProblems: lines(text.ignored),
      textAllowlist: lines(text.allow),
    });

  return (
    <Modal
      wide
      title={isNew ? t('newSite') : s.id}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={submit} disabled={!s.id.trim() || !s.baseUrl.trim()}>
            {t('save')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t('siteId')} hint={t('siteIdHint')}>
          <input value={s.id} onChange={(e) => set({ id: e.target.value })} placeholder="demo-casino-ar" />
        </Field>
        <Field label={t('brand')}>
          <input value={s.brand} onChange={(e) => set({ brand: e.target.value })} placeholder="DEMOCASINO" />
        </Field>
        <Field label={t('baseUrl')}>
          <input value={s.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder="https://demo-casino.example" />
        </Field>
        <Field label={t('geo')} hint={t('geoHint')}>
          <select value={s.geo} onChange={(e) => setGeo(e.target.value as Geo)}>
            {Object.keys(GEOS).map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </Field>
        <Field label={t('accountCurrency')}>
          <input value={s.currency} onChange={(e) => set({ currency: e.target.value })} />
        </Field>
        <Field label={t('locale')}>
          <input value={s.locale} onChange={(e) => set({ locale: e.target.value })} />
        </Field>
        <Field label={t('timezone')}>
          <input value={s.timezoneId} onChange={(e) => set({ timezoneId: e.target.value })} />
        </Field>
        <Field label={t('proxyKey')}>
          <select value={s.proxyEnv} onChange={(e) => set({ proxyEnv: e.target.value })}>
            {Object.keys(GEOS).map((g) => (
              <option key={g}>PROXY_{g}</option>
            ))}
          </select>
        </Field>
        <Field label={t('languages')}>
          <div className="row">
            {LANGS.map((l) => (
              <label key={l} className="check">
                <input type="checkbox" checked={s.languages.includes(l)} onChange={() => set({ languages: toggle(s.languages, l) })} /> {l}
              </label>
            ))}
          </div>
        </Field>
        <Field label={t('defaultLanguage')}>
          <select value={s.defaultLanguage} onChange={(e) => set({ defaultLanguage: e.target.value })}>
            {LANGS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </Field>
        <Field label={t('viewport')}>
          <div className="row">
            <input type="number" value={s.viewport.width} onChange={(e) => set({ viewport: { ...s.viewport, width: Number(e.target.value) || 800 } })} />
            ×
            <input type="number" value={s.viewport.height} onChange={(e) => set({ viewport: { ...s.viewport, height: Number(e.target.value) || 860 } })} />
          </div>
        </Field>
        <Field label={t('mirrors')}>
          <textarea rows={4} value={text.mirrors} onChange={(e) => setText({ ...text, mirrors: e.target.value })} placeholder="https://mirror.demo-casino.example" />
        </Field>
        <Field label={t('routes')} hint={t('routesHint')}>
          <textarea rows={4} className="mono" value={text.routes} onChange={(e) => setText({ ...text, routes: e.target.value })} />
        </Field>
        <Field label={t('disabledGames')}>
          <div className="stack" style={{ gap: 6, maxHeight: 150, overflow: 'auto' }}>
            {games.map((g) => (
              <label key={g.slug} className="check small">
                <input
                  type="checkbox"
                  checked={(s.disabledGames ?? []).includes(g.slug)}
                  onChange={() => set({ disabledGames: toggle(s.disabledGames ?? [], g.slug) })}
                />{' '}
                {g.provider} · {g.slug}
              </label>
            ))}
          </div>
        </Field>
        <Field label={t('ignoredProblems')}>
          <textarea rows={3} className="mono" value={text.ignored} onChange={(e) => setText({ ...text, ignored: e.target.value })} />
        </Field>
        <Field label={t('textAllowlist')}>
          <textarea rows={3} className="mono" value={text.allow} onChange={(e) => setText({ ...text, allow: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
