import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { CircleCheck, Flag, Lock, X, CircleSlash, type LucideIcon } from 'lucide-react';
import { toastStore, useT, type ApiError } from './lib.ts';

export function Btn({ kind = 'plain', busy, icon: Icon, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'plain' | 'quiet' | 'danger'; busy?: boolean; icon?: LucideIcon }) {
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={`btn btn-${kind} ${p.className ?? ''}`}>{Icon && <Icon size={17} aria-hidden />}{children}</button>;
}
export function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={`field${wide ? ' wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export const Problem = ({ error }: { error: ApiError | Error | null | undefined }) => (error ? <p className="problem" role="alert" key={error.message} ref={(el) => el?.scrollIntoView({ block: 'nearest' })}>{error.message}</p> : null);

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); d.querySelector<HTMLElement>('form :is(input:not([type=hidden]), select, textarea)')?.focus(); return () => d.close(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
    <div className="dialog-body"><header><h2 id={id}>{title}</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button></header>{children}</div>
  </dialog>;
}
export const STATUS: Record<string, { name: string; icon: LucideIcon }> = { available: { name: 'Available', icon: CircleCheck }, reserved: { name: 'Reserved', icon: Flag }, sold: { name: 'Sold', icon: Lock }, blocked: { name: 'Blocked', icon: CircleSlash } };
export function UnitStatus({ s, n }: { s: string; n?: number }) { const t = useT(), x = STATUS[s], I = x.icon; return <span className={`ustatus ${s}`}><I size={15} aria-hidden />{t(x.name)}{n !== undefined && <b>{n}</b>}</span>; }
export function Stage({ s }: { s?: { name: string; kind: string } }) { const t = useT(); return s ? <span className={`stage ${s.kind}`}>{t(s.name)}</span> : null; }
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="empty"><p>{children}</p>{action}</div>;
export function Load({ q, children }: { q: { isPending: boolean; error: Error | null; refetch: () => void }; children: ReactNode }) {
  if (q.isPending) return <div className="skeleton" role="status"><span className="sr">Loading</span><i /><i /><i /></div>;
  if (q.error) return <Empty action={<Btn onClick={() => q.refetch()}>Try again</Btn>}>{q.error.message}</Empty>;
  return <>{children}</>;
}
export function Head({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) { return <header className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="actions">{children}</div></header>; }
export function Toast() { const t = toastStore.use(); return <div className="toast-zone" aria-live="polite">{t && <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`}>{t.text}</div>}</div>; }

/** One hue, value written beside every bar, so colour never carries the meaning alone. */
export function Bars({ rows, fmt = String, onPick }: { rows: { key?: string; name: string; n: number; note?: string }[]; fmt?: (n: number) => string; onPick?: (key: string) => void }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return <ul className="bars">{rows.map((r, i) => { const inner = <><span className="bar-name">{r.name}</span><span className="bar-track"><i style={{ width: `${(r.n / max) * 100}%`, animationDelay: `${i * 35}ms` }} /></span><b>{fmt(r.n)}</b></>;
    return <li key={r.name} title={r.note}>{onPick && r.key ? <button type="button" onClick={() => onPick(r.key!)}>{inner}</button> : <div>{inner}</div>}</li>; })}</ul>;
}
