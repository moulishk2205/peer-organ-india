import { cloneElement, isValidElement, useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { X } from '@phosphor-icons/react';
import { toneOf, title } from '../lib/format';
import { useLive } from '../lib/live';
import { tr, trn } from '../lib/i18n';

/** Load data with loading / error state and a reload function. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    setError(null);
    try {
      setData(await fnRef.current());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    setLoading(true);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload, setData };
}

/** Wrap an async action: disables while running and toasts errors/success. */
export function useAction() {
  const { toast } = useLive();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const r = await fn();
        if (success) toast(success, 'ok');
        return r;
      } catch (e) {
        toast((e as Error).message, 'error');
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { busy, run };
}

export function Badge({ status, children, tone }: { status?: string | null; children?: ReactNode; tone?: string }) {
  return <span className={`badge ${tone ?? toneOf(status)}`}>{children ?? title(status)}</span>;
}

export function PageHeader({ eyebrow, title: t, sub, actions }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{t}</h1>
        {sub && <p className="muted" style={{ marginTop: 4 }}>{sub}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Card({ title: t, actions, children, className = '', pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {(t || actions) && (
        <div className="card-head">
          <h3>{t}</h3>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {pad ? <div className="card-body">{children}</div> : children}
    </section>
  );
}

export function Kpi({ label, value, sub, to, tone }: { label: string; value: ReactNode; sub?: ReactNode; to?: string; tone?: 'danger' | 'warn' | 'ok' }) {
  const inner = (
    <div className="card kpi">
      <div className="label">{label}</div>
      <div className={`value ${tone ? tone + '-text' : ''}`}>{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
  return to ? <Link to={to} style={{ color: 'inherit', textDecoration: 'none' }}>{inner}</Link> : inner;
}

export function Loading({ label = tr("Loading…") }: { label?: string }) {
  return (
    <div className="skeleton" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <i aria-hidden /><i aria-hidden /><i aria-hidden /><i aria-hidden />
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="alert-box error row between">
      <span>{error}</span>
      {onRetry && <button className="btn sm" onClick={onRetry}>{tr("Retry")}</button>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  const autoId = useId();
  // Associate the label with the control for screen readers and click-to-focus.
  let id: string | undefined;
  let control = children;
  if (isValidElement(children) && ['input', 'select', 'textarea'].includes(children.type as string)) {
    const props = children.props as { id?: string };
    id = props.id ?? autoId;
    control = cloneElement(children as ReactElement<{ id?: string }>, { id });
  }
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {control}
      {hint && <div className="hint">{hint}</div>}
      {error && <div className="err">{error}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title: t, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{t}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label={tr("Close")}><X size={16} aria-hidden /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, ReactNode][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Live countdown to a deadline. */
export function Countdown({ to, urgentMinutes = 10 }: { to: string | Date | null | undefined; urgentMinutes?: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  if (!to) return <span className="muted">—</span>;
  const ms = new Date(to).getTime() - now;
  if (ms <= 0) return <span className="countdown urgent">{tr("expired")}</span>;
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const txt = h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(sec).padStart(2, '0')}`;
  return <span className={`countdown ${ms < urgentMinutes * 60000 ? 'urgent' : ''}`}>{txt}</span>;
}

/** Viability window bar for an organ (hours left of max cold ischaemia time). */
export function ViabilityBar({ hoursLeft, maxHours }: { hoursLeft: number | null | undefined; maxHours: number }) {
  if (hoursLeft === null || hoursLeft === undefined) return <span className="faint">{trn("Starts at cross clamp · max {0} h", { 0: maxHours })}</span>;
  const frac = Math.max(0, Math.min(1, hoursLeft / maxHours));
  const tone = frac < 0.25 ? 'danger' : frac < 0.5 ? 'warn' : '';
  return (
    <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
      <div className={`bar ${tone}`} title={tr("{0} of {1} h left", hoursLeft.toFixed(1), maxHours)}>
        <span style={{ width: `${frac * 100}%` }} />
      </div>
      <span className={`small ${tone ? tone + '-text' : 'muted'}`}>{hoursLeft <= 0 ? tr("Viability window exceeded") : tr("{0} h of {1} h left", hoursLeft.toFixed(1), maxHours)}</span>
    </div>
  );
}

export function KV({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v], i) => (
        <div key={i} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Horizontal bar for explanations (e.g. AI feature effects, points). */
export function HBar({ label, value, max, display, tone }: { label: ReactNode; value: number; max: number; display?: ReactNode; tone?: 'danger' | 'warn' | '' }) {
  const w = max > 0 ? Math.min(100, (Math.abs(value) / max) * 100) : 0;
  return (
    <div className="hbar">
      <span className="muted">{label}</span>
      <div className={`bar ${tone ?? ''}`}>
        <span style={{ width: `${w}%` }} />
      </div>
      <span className="mono right">{display ?? value}</span>
    </div>
  );
}

export function Confirm({ open, onClose, onConfirm, title: t, children, confirmLabel = tr("Confirm"), danger, busy }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; children: ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={t} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy} onClick={onConfirm}>{confirmLabel}</button></>}>
      {children}
    </Modal>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useLive();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`} onClick={() => dismiss(t.id)}>
          {t.link ? <Link to={t.link}>{t.text}</Link> : t.text}
        </div>
      ))}
    </div>
  );
}
