import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, attachmentUrl, get, type Bug, type Evidence, type Severity, type Status } from '../api';
import { Timeline } from '../components/charts';
import { CopyButton, ExplanationView, groupByCause, vendorReport } from '../components/Failure';
import { Shot } from '../components/Shot';
import { BugBadge, ErrorBox, Field, fmtTime, Loading, projectLabel, SevBadge, useConfirm, useToast } from '../components/ui';
import { useT } from '../i18n';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];

export function BugPage({ admin }: { admin: boolean }) {
  const t = useT();
  const id = Number(useParams().id);
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ['bug', id], queryFn: () => get<{ bug: Bug; evidence: Evidence[] }>(`/bugs/${id}`) });
  const status = useQuery({ queryKey: ['status'], queryFn: () => get<Status>('/status'), enabled: admin });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const { bug, evidence } = q.data!;
  const causes = groupByCause(evidence.map((e) => ({ ...e, id: `${e.project}|${e.title}` }))).flatMap((g) => (g.explain ? [g.explain] : []));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['bug', id] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast.ok(ok);
      refresh();
    } catch (e) {
      toast.fail(e);
    }
  };

  return (
    <div className="stack">
      <div className="crumbs">
        <Link to="/bugs">{t('bugs')}</Link> / <b>#{bug.id}</b>
      </div>
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <h1>
            #{bug.id} {bug.title}
          </h1>
          <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
            <BugBadge status={bug.status} />
            <SevBadge severity={bug.severity} />
            {bug.regressions > 0 && <span className="badge status-reopened">↺ {t('regressions')} {t('timesN', { n: bug.regressions })}</span>}
          </div>
        </div>
        {admin && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setEditing(true)}>
              ✎ {t('edit')}
            </button>
            <button className="btn" onClick={() => act(() => api('PUT', `/bugs/${id}`, { ...bug, closed: !bug.closed }), t('saved'))}>
              {bug.closed ? t('reopenBug') : t('closeBug')}
            </button>
            {status.data?.trackers.map((tr) => (
              <button
                key={tr.id}
                className="btn"
                title={t('notImplemented')}
                onClick={() => act(() => api('POST', `/bugs/${id}/tracker/${tr.id}`))}
              >
                ↗ {t('sendTo', { name: tr.name })}
              </button>
            ))}
            <button
              className="btn danger"
              onClick={() => confirm() && act(async () => (await api('DELETE', `/bugs/${id}`), navigate('/bugs')))}
            >
              {t('deleteBug')}
            </button>
          </div>
        )}
      </div>

      <div className="grid two">
        <div className="card card-body">
          <dl className="kv">
            <dt>{t('firstSeen')}</dt>
            <dd>{fmtTime(bug.firstSeen, t, true)}</dd>
            <dt>{t('lastSeen')}</dt>
            <dd>{fmtTime(bug.lastSeen, t, true)}</dd>
            <dt>{t('history')}</dt>
            <dd>
              <Timeline bug={bug} />
            </dd>
          </dl>
          {bug.description && (
            <>
              <h3 style={{ marginTop: 18 }}>{t('description')}</h3>
              <div className="desc">{bug.description}</div>
            </>
          )}
        </div>
        {admin && (
          <div className="card card-body">
            <h3>{t('linkedTests')}</h3>
            <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>
              {bug.testIds.map((tid) => {
                const [project, key] = tid.split('|');
                return (
                  <li key={tid}>
                    <span className="tag">{projectLabel(project)}</span> {key}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {causes.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>{t('exHowTo')}</h2>
            <CopyButton
              label={t('copyForPlatform')}
              text={causes.map((c) => vendorReport(c, { seen: bug.lastSeen?.slice(0, 16).replace('T', ' ').concat(' UTC') })).join('\n\n---\n\n')}
            />
          </div>
          <div className="card-body">
            {causes.map((c) => (
              <div key={c.cause} style={{ marginBottom: 12 }}>
                {causes.length > 1 && <b>{c.title[t.lang]}</b>}
                <ExplanationView e={c} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>{t('evidence')}</h2>
          <span className="faint small">{t('evidenceHint')}</span>
        </div>
        <div className="card-body evidence">
          {!evidence.some((e) => e.attachments.length) && <div className="empty">{t('noEvidence')}</div>}
          {evidence.map((e) => {
            const shots = e.attachments.filter((a) => a.contentType.startsWith('image/'));
            const videos = e.attachments.filter((a) => a.contentType.startsWith('video/'));
            const other = e.attachments.filter((a) => !/^(image|video)\//.test(a.contentType));
            return (
              <div key={`${e.runId}-${e.project}-${e.title}`} className="stack">
                <div>
                  <span className="tag">{projectLabel(e.project)}</span> <b>{e.title}</b>
                  {admin && (
                    <>
                      {' '}
                      · <Link to={`/runs/${e.runId}`}>{t('run')}</Link>
                    </>
                  )}
                </div>
                {e.error && (
                  <details>
                    <summary className="small muted">{t('errorText')}</summary>
                    <pre className="err">{e.error}</pre>
                  </details>
                )}
                {shots.map((a) => (
                  <Shot
                    key={a.id}
                    attachmentId={a.id}
                    annotations={e.annotations.filter((x) => x.attachmentId === a.id)}
                    onAdd={admin ? (box, note) => act(() => api('POST', `/bugs/${id}/annotations`, { attachmentId: a.id, ...box, note })) : undefined}
                    onDelete={admin ? (aid) => act(() => api('DELETE', `/annotations/${aid}`)) : undefined}
                  />
                ))}
                {videos.map((a) => (
                  <video key={a.id} src={attachmentUrl(a.id)} controls preload="metadata" style={{ maxWidth: '100%', borderRadius: 8 }} />
                ))}
                {other.length > 0 && (
                  <div className="row small">
                    {other.map((a) => (
                      <a key={a.id} href={attachmentUrl(a.id)} download>
                        ⤓ {a.name}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {editing && <BugEditor bug={bug} onClose={() => setEditing(false)} onSaved={refresh} />}
    </div>
  );
}

export function BugEditor({
  bug,
  testIds,
  onClose,
  onSaved,
}: {
  bug?: Bug;
  testIds?: string[];
  onClose: () => void;
  onSaved: (bug: Bug) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [title, setTitle] = useState(bug?.title ?? '');
  const [description, setDescription] = useState(bug?.description ?? '');
  const [severity, setSeverity] = useState<Severity>(bug?.severity ?? 'medium');
  const save = async () => {
    try {
      const body = { title, description, severity, closed: bug?.closed ?? false, testIds };
      const saved = bug ? await api<Bug>('PUT', `/bugs/${bug.id}`, body) : await api<Bug>('POST', '/bugs', body);
      onSaved(saved);
      onClose();
    } catch (e) {
      toast.fail(e);
    }
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog">
        <div className="modal-head">
          <h2>{bug ? `#${bug.id}` : t('newBug')}</h2>
          <button className="btn ghost sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body stack">
          <Field label={t('bugTitle')}>
            <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </Field>
          <Field label={t('severity')}>
            <div className="seg">
              {SEVERITIES.map((s) => (
                <button key={s} className={severity === s ? 'active' : ''} onClick={() => setSeverity(s)}>
                  {t(`sev_${s}`)}
                </button>
              ))}
            </div>
          </Field>
          <Field label={t('description')}>
            <textarea rows={8} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={save} disabled={!title.trim()}>
            {bug ? t('save') : t('create')}
          </button>
        </div>
      </div>
    </div>
  );
}
