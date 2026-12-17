import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type Lang } from '../api';
import { LangSwitch } from '../App';
import { useT } from '../i18n';

export function Login({ lang, onLang }: { lang: Lang; onLang: (l: Lang) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('POST', '/auth/login', { username, password });
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setError((err as Error).message === 'Wrong username or password' ? t('wrongLogin') : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="card login-card stack" onSubmit={submit}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="brand">
            <span className="brand-mark">✓</span> {t('appName')}
          </div>
          <LangSwitch lang={lang} onChange={onLang} light />
        </div>
        <label className="field">
          <span>{t('username')}</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label className="field">
          <span>{t('password')}</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <div className="notice bad">{error}</div>}
        <button className="btn primary" disabled={busy} style={{ justifyContent: 'center' }}>
          {t('signIn')}
        </button>
      </form>
    </div>
  );
}
