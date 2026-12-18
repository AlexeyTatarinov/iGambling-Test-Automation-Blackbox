import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, get, type Status } from '../api';
import { ErrorBox, Field, fmtTime, Loading, Switch, useConfirm, useToast } from '../components/ui';
import { useT } from '../i18n';

interface Schedule {
  id: string;
  name: string;
  cron: string;
  kinds: ('public' | 'games' | 'auth' | 'unit')[];
  sites: string[];
  enabled: boolean;
}
interface Settings {
  workers: number;
  retries: number;
  keepRuns: number;
  schedules: Schedule[];
  disabledTests: string[];
  notify: { newFailures: boolean; fixed: boolean; runErrors: boolean };
}
interface EnvKey {
  key: string;
  group: string;
  secret: boolean;
  set: boolean;
  value?: string;
}

export function SettingsPage() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ['config', 'settings'], queryFn: () => get<Settings>('/config/settings') });
  const status = useQuery({ queryKey: ['status'], queryFn: () => get<Status>('/status') });
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (q.isLoading || !s) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const dirty = JSON.stringify(s) !== JSON.stringify(q.data);
  const siteIds = status.data?.sites.map((x) => x.id) ?? [];
  const next = (id: string) => status.data?.schedules.find((x) => x.id === id);
  const setSchedule = (id: string, patch: Partial<Schedule>) =>
    setS({ ...s, schedules: s.schedules.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = async () => {
    try {
      await api('PUT', '/config/settings', s);
      toast.ok(t('saved'));
      qc.invalidateQueries({ queryKey: ['config', 'settings'] });
      qc.invalidateQueries({ queryKey: ['status'] });
    } catch (e) {
      toast.fail(e);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('settings')}</h1>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{t('general')}</h2>
        </div>
        <div className="card-body row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label={t('workers')}>
            <input type="number" min={1} max={8} value={s.workers} onChange={(e) => setS({ ...s, workers: Number(e.target.value) })} />
          </Field>
          <Field label={t('retries')}>
            <input type="number" min={0} max={3} value={s.retries} onChange={(e) => setS({ ...s, retries: Number(e.target.value) })} />
          </Field>
          <Field label={t('keepRuns')}>
            <input type="number" min={5} value={s.keepRuns} onChange={(e) => setS({ ...s, keepRuns: Number(e.target.value) })} />
          </Field>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{t('schedules')}</h2>
          <button
            className="btn sm"
            onClick={() =>
              setS({
                ...s,
                schedules: [...s.schedules, { id: `s-${Date.now().toString(36)}`, name: '', cron: '0 */6 * * *', kinds: ['public'], sites: [], enabled: true }],
              })
            }
          >
            + {t('add')}
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead>
              <tr>
                <th />
                <th>{t('scheduleName')}</th>
                <th>{t('cron')}</th>
                <th>{t('kinds')}</th>
                <th>{t('sites')}</th>
                <th>{t('nextRun')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.schedules.map((x) => (
                <tr key={x.id}>
                  <td>
                    <Switch checked={x.enabled} onChange={(v) => setSchedule(x.id, { enabled: v })} />
                  </td>
                  <td>
                    <input value={x.name} onChange={(e) => setSchedule(x.id, { name: e.target.value })} style={{ minWidth: 140 }} />
                  </td>
                  <td>
                    <input className="mono" value={x.cron} onChange={(e) => setSchedule(x.id, { cron: e.target.value })} style={{ width: 130 }} />
                  </td>
                  <td className="nowrap">
                    {(['public', 'games', 'auth', 'unit'] as const).map((k) => (
                      <label key={k} className="check small" style={{ marginRight: 8 }}>
                        <input type="checkbox" checked={x.kinds.includes(k)} onChange={() => setSchedule(x.id, { kinds: toggle(x.kinds, k) })} /> {t(`kind_${k}`)}
                      </label>
                    ))}
                  </td>
                  <td className="nowrap">
                    {siteIds.map((id) => (
                      <label key={id} className="check small" style={{ marginRight: 8 }}>
                        <input type="checkbox" checked={x.sites.includes(id)} onChange={() => setSchedule(x.id, { sites: toggle(x.sites, id) })} /> {id}
                      </label>
                    ))}
                    {!x.sites.length && <span className="faint small">{t('allSites')}</span>}
                  </td>
                  <td className="small muted nowrap">{next(x.id)?.valid === false ? '⚠' : fmtTime(next(x.id)?.next, t)}</td>
                  <td className="nowrap">
                    <button
                      className="btn sm"
                      disabled={dirty}
                      onClick={() => api('POST', `/schedules/${x.id}/run`).then(() => toast.ok(t('rs_queued')), toast.fail)}
                    >
                      ▶ {t('runNow')}
                    </button>{' '}
                    <button
                      className="btn sm ghost danger"
                      onClick={() => confirm() && setS({ ...s, schedules: s.schedules.filter((y) => y.id !== x.id) })}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{t('notifications')}</h2>
          <button className="btn sm" onClick={() => api('POST', '/telegram/test').then(() => toast.ok('✓'), toast.fail)}>
            {t('sendTest')}
          </button>
        </div>
        <div className="card-body stack">
          {(
            [
              ['newFailures', 'notifyNew'],
              ['fixed', 'notifyFixed'],
              ['runErrors', 'notifyErrors'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="check">
              <Switch checked={s.notify[k]} onChange={(v) => setS({ ...s, notify: { ...s.notify, [k]: v } })} /> {t(label)}
            </label>
          ))}
        </div>
      </div>

      <div className="sticky-save">
        {dirty && <span className="muted small">{t('unsaved')}</span>}
        <button className="btn" disabled={!dirty} onClick={() => setS(q.data!)}>
          {t('cancel')}
        </button>
        <button className="btn primary" disabled={!dirty} onClick={save}>
          {t('save')}
        </button>
      </div>

      <EnvCard />

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <h2>{t('sessions')}</h2>
          </div>
          <div>
            {status.data?.sessions.map((x) => (
              <div key={x.site} className="list-item">
                <b className="grow">{x.site}</b>
                <span className="small muted">
                  {t('savedAt')}: {fmtTime(x.savedAt, t)}
                </span>
                <span className={`badge ${x.autoLogin ? 'st-passed' : 'st-skipped'}`}>
                  {t('autoLogin')}: {x.autoLogin ? t('yes') : t('no')}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>{t('integrations')}</h2>
          </div>
          <div className="card-body">
            <p className="faint small" style={{ marginTop: 0 }}>
              {t('integrationsHint')}
            </p>
            {status.data?.trackers.map((x) => (
              <div key={x.id} className="row" style={{ marginBottom: 6 }}>
                <b>{x.name}</b>
                <span className={`badge ${x.configured ? 'st-passed' : 'st-skipped'}`}>{x.configured ? t('configured') : t('notSet')}</span>
                {!x.implemented && <span className="badge st-flaky">{t('notImplemented')}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function EnvCard() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['env'], queryFn: () => get<EnvKey[]>('/env') });
  const [values, setValues] = useState<Record<string, string>>({});
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const groups = [...new Set(q.data!.map((k) => k.group))];
  const changed = Object.keys(values).length > 0;
  const save = async () => {
    try {
      await api('PUT', '/env', values);
      setValues({});
      toast.ok(t('saved'));
      qc.invalidateQueries({ queryKey: ['env'] });
      qc.invalidateQueries({ queryKey: ['status'] });
    } catch (e) {
      toast.fail(e);
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <h2>{t('secrets')}</h2>
        <button className="btn primary sm" disabled={!changed} onClick={save}>
          {t('save')}
        </button>
      </div>
      <div className="card-body stack">
        <p className="faint small" style={{ margin: 0 }}>
          {t('secretsHint')}
        </p>
        {groups.map((g) => (
          <div key={g}>
            <h3 style={{ textTransform: 'capitalize' }}>{g}</h3>
            <div className="form-grid">
              {q.data!
                .filter((k) => k.group === g)
                .map((k) => (
                  <Field key={k.key} label={k.key}>
                    <div className="row">
                      <input
                        className="mono grow"
                        type={k.secret ? 'password' : 'text'}
                        autoComplete="off"
                        placeholder={k.secret ? (k.set ? `•••• (${t('isSet')})` : t('notSet')) : t('notSet')}
                        value={values[k.key] ?? (k.secret ? '' : k.value ?? '')}
                        onChange={(e) => setValues({ ...values, [k.key]: e.target.value })}
                      />
                    </div>
                  </Field>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
