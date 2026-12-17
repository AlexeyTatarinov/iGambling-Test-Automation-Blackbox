import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, get, type Lang, type Role, type User } from '../api';
import { ErrorBox, Field, fmtTime, Loading, Modal, useConfirm, useToast } from '../components/ui';
import { LANG_NAMES, useT } from '../i18n';

export function UsersPage({ me }: { me: User }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<User[]>('/users') });
  const audit = useQuery({ queryKey: ['audit'], queryFn: () => get<{ id: number; at: string; username: string; action: string; details: string | null }[]>('/audit') });
  const [creating, setCreating] = useState(false);
  if (users.isLoading) return <Loading />;
  if (users.error) return <ErrorBox error={users.error} />;
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast.ok(t('saved'));
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
    } catch (e) {
      toast.fail(e);
    }
  };
  const resetPassword = (u: User) => {
    const password = window.prompt(`${t('newPassword')} — ${u.username}`);
    if (password) act(() => api('PUT', `/users/${u.id}`, { password }));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('users')}</h1>
        <button className="btn primary" onClick={() => setCreating(true)}>
          + {t('newUser')}
        </button>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="tbl">
          <thead>
            <tr>
              <th>{t('username')}</th>
              <th>{t('role')}</th>
              <th>{t('language')}</th>
              <th className="hide-mobile">{t('created')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.data!.map((u) => (
              <tr key={u.id}>
                <td>
                  <b>{u.username}</b> {u.id === me.id && <span className="faint">(you)</span>}
                </td>
                <td>
                  <select
                    value={u.role}
                    disabled={u.id === me.id}
                    onChange={(e) => act(() => api('PUT', `/users/${u.id}`, { role: e.target.value }))}
                  >
                    <option value="admin">{t('roleAdmin')}</option>
                    <option value="viewer">{t('roleViewer')}</option>
                  </select>
                </td>
                <td>{LANG_NAMES[u.lang]}</td>
                <td className="muted small hide-mobile">{fmtTime(u.createdAt, t, true)}</td>
                <td className="nowrap right">
                  <button className="btn sm" onClick={() => resetPassword(u)}>
                    {t('changePassword')}
                  </button>{' '}
                  {u.id !== me.id && (
                    <button className="btn sm ghost danger" onClick={() => confirm() && act(() => api('DELETE', `/users/${u.id}`))}>
                      {t('delete')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <MyPassword />

      <div className="card">
        <div className="card-head">
          <h2>{t('auditLog')}</h2>
        </div>
        <div style={{ maxHeight: 360, overflow: 'auto' }}>
          <table className="tbl">
            <tbody>
              {(audit.data ?? []).map((a) => (
                <tr key={a.id}>
                  <td className="muted small nowrap">{fmtTime(a.at, t)}</td>
                  <td className="small">{a.username}</td>
                  <td className="small mono">{a.action}</td>
                  <td className="small faint mono hide-mobile" style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {a.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {creating && <NewUser onClose={() => setCreating(false)} onDone={() => qc.invalidateQueries({ queryKey: ['users'] })} />}
    </div>
  );
}

function NewUser({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [lang, setLang] = useState<Lang>(t.lang);
  const save = async () => {
    try {
      await api('POST', '/users', { username, password, role, lang });
      onDone();
      onClose();
    } catch (e) {
      toast.fail(e);
    }
  };
  return (
    <Modal
      title={t('newUser')}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={save}>
            {t('create')}
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label={t('username')}>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoFocus />
        </Field>
        <Field label={t('password')} hint="≥ 10">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label={t('role')}>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="viewer">{t('roleViewer')}</option>
            <option value="admin">{t('roleAdmin')}</option>
          </select>
        </Field>
        <Field label={t('language')}>
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            {(['ru', 'uk', 'en'] as Lang[]).map((l) => (
              <option key={l} value={l}>
                {LANG_NAMES[l]}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

function MyPassword() {
  const t = useT();
  const toast = useToast();
  const [currentPassword, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const save = async () => {
    try {
      await api('PUT', '/auth/me', { currentPassword, password });
      setCurrent('');
      setPassword('');
      toast.ok(t('passwordChanged'));
    } catch (e) {
      toast.fail(e);
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <h2>{t('myAccount')}</h2>
      </div>
      <div className="card-body row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label={t('currentPassword')}>
          <input type="password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label={t('newPassword')}>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <button className="btn" disabled={!currentPassword || password.length < 10} onClick={save}>
          {t('changePassword')}
        </button>
      </div>
    </div>
  );
}
