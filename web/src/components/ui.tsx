import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { BugStatus, RunStatus, Severity, TestStatus, Verdict } from '../api';
import { useT, type T } from '../i18n';

// ---------- formatting ----------

export function fmtTime(iso: string | undefined, t: T, withYear = false): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(t.locale, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function dur(ms: number | null | undefined): string {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function ago(iso: string | undefined, t: T): string {
  if (!iso) return '—';
  const rtf = new Intl.RelativeTimeFormat(t.locale, { numeric: 'auto' });
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export const runDuration = (r: { startedAt?: string; finishedAt?: string }) =>
  r.startedAt ? (r.finishedAt ? new Date(r.finishedAt).getTime() : Date.now()) - new Date(r.startedAt).getTime() : null;

/** "demo-casino-co:public" → "demo-casino-co · public" */
export const projectLabel = (p: string) => p.replace(':', ' · ');
export const firstLine = (e?: string) => (e ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
export const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

// ---------- badges ----------

export function RunBadge({ status }: { status: RunStatus }) {
  const t = useT();
  return <span className={`badge st-${status}`}>{t(`rs_${status}`)}</span>;
}

export function TestBadge({ status }: { status: TestStatus }) {
  const t = useT();
  return <span className={`badge st-${status}`}>{t(`ts_${status}`)}</span>;
}

export function BugBadge({ status }: { status: BugStatus }) {
  const t = useT();
  return <span className={`badge status-${status}`}>{t(`st_${status}`)}</span>;
}

export function SevBadge({ severity }: { severity: Severity }) {
  const t = useT();
  return <span className={`badge sev-${severity}`}>{t(`sev_${severity}`)}</span>;
}

const VERDICT_KEY = { 'site-bug': 'v_site_bug', 'test-bug': 'v_test_bug', environment: 'v_environment', ignored: 'v_ignored' } as const;
export const verdictLabel = (v: Verdict | undefined, t: T) => (v ? t(VERDICT_KEY[v]) : t('v_none'));
export function VerdictBadge({ verdict }: { verdict?: Verdict }) {
  const t = useT();
  return <span className={`badge v-${verdict ?? 'none'}`}>{verdictLabel(verdict, t)}</span>;
}

export function Dots({ history }: { history: { status: TestStatus; at: string }[] }) {
  const t = useT();
  return (
    <span className="dots">
      {[...history].reverse().map((h, i) => (
        <i key={i} className={`dot ${h.status}`} title={`${fmtTime(h.at, t)} · ${t(`ts_${h.status}`)}`} />
      ))}
    </span>
  );
}

// ---------- small pieces ----------

export const Loading = () => <div className="empty">{useT()('loading')}</div>;

export function ErrorBox({ error }: { error: unknown }) {
  const t = useT();
  return (
    <div className="notice bad">
      {t('loadFailed')}: {(error as Error)?.message ?? String(error)}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span />
    </label>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="faint">{hint}</small>}
    </label>
  );
}

export function Modal({
  title,
  onClose,
  children,
  foot,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

// ---------- toasts ----------

type Toast = { id: number; text: string; bad: boolean };
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});

export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, bad = false) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, text, bad }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), bad ? 6000 : 2500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {list.map((x) => (
          <div key={x.id} className={`toast${x.bad ? ' bad' : ''}`}>
            {x.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastCtx);
  return { ok: (text: string) => push(text), fail: (e: unknown) => push((e as Error)?.message ?? String(e), true) };
}

export function useConfirm() {
  const t = useT();
  return (text?: string) => window.confirm(text ?? t('confirmDelete'));
}
