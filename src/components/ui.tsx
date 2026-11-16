import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Info, Volume2, X, AlertCircle } from 'lucide-react';
import type { WordLevel } from '../lib/types';
import { getDB } from '../lib/store';
import { speak } from '../lib/audio';
import { cx } from '../lib/utils';

// ───────────── Toasts ─────────────
interface ToastItem {
  id: number;
  text: string;
  tone: 'ink' | 'sage' | 'coral';
}
let toasts: ToastItem[] = [];
const toastListeners = new Set<() => void>();
let toastId = 0;
export function toast(text: string, tone: ToastItem['tone'] = 'ink', ms = 2600) {
  const id = ++toastId;
  toasts = [...toasts.filter((t) => t.text !== text), { id, text, tone }].slice(-3);
  toastListeners.forEach((l) => l());
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    toastListeners.forEach((l) => l());
  }, ms);
}
export function Toasts() {
  const list = useSyncExternalStore(
    (l) => {
      toastListeners.add(l);
      return () => toastListeners.delete(l);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={cx('toast', t.tone !== 'ink' && t.tone)}>
          {t.tone === 'sage' ? <CheckCircle2 size={16} /> : t.tone === 'coral' ? <AlertCircle size={16} /> : <Info size={16} />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

// ───────────── Modal ─────────────
export function Modal({
  title,
  sub,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  // portal to <body>: an ancestor with an entrance animation (.fade-in keeps a transform) would otherwise trap the fixed overlay
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'wide')} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <div className="modal-title">{title}</div>
            {sub && <div className="muted small mt-8">{sub}</div>}
          </div>
          <button className="btn ghost icon sm" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ───────────── Confirm ─────────────
interface ConfirmReq {
  title: string;
  body: string;
  ok: string;
  danger?: boolean;
  resolve: (v: boolean) => void;
}
let confirmReq: ConfirmReq | null = null;
const confirmListeners = new Set<() => void>();
export function confirmDialog(title: string, body: string, ok = 'Xác nhận', danger = true): Promise<boolean> {
  return new Promise((resolve) => {
    confirmReq = { title, body, ok, danger, resolve };
    confirmListeners.forEach((l) => l());
  });
}
export function ConfirmHost() {
  const req = useSyncExternalStore(
    (l) => {
      confirmListeners.add(l);
      return () => confirmListeners.delete(l);
    },
    () => confirmReq,
  );
  if (!req) return null;
  const close = (v: boolean) => {
    req.resolve(v);
    confirmReq = null;
    confirmListeners.forEach((l) => l());
  };
  return (
    <Modal
      title={req.title}
      onClose={() => close(false)}
      footer={
        <>
          <button className="btn" onClick={() => close(false)}>
            Hủy
          </button>
          <button className={cx('btn', req.danger ? 'dark' : 'primary')} onClick={() => close(true)} autoFocus>
            {req.ok}
          </button>
        </>
      }
    >
      <p className="muted">{req.body}</p>
    </Modal>
  );
}

// ───────────── Small pieces ─────────────
export function Avatar({ name, color, size }: { name: string; color: string; size?: 'lg' }) {
  const parts = name.trim().split(/\s+/);
  const initials = ((parts.length > 1 ? parts[parts.length - 1][0] : '') + (parts[0]?.[0] || '')).toUpperCase();
  const shown = parts.length > 1 ? (parts[parts.length - 2]?.[0] || '') + parts[parts.length - 1][0] : initials;
  return (
    <span className={cx('avatar', size)} style={{ background: color }} aria-hidden>
      {shown.toUpperCase()}
    </span>
  );
}

export const LEVEL_META: Record<WordLevel, { label: string; studentLabel: string; tone: string; pct: string }> = {
  new: { label: 'Chưa học', studentLabel: 'Chưa học', tone: '', pct: '0%' },
  learning: { label: 'Đang học · hay sai', studentLabel: 'Đang ôn', tone: 'ochre', pct: '50%' },
  mastered: { label: 'Đã thuộc', studentLabel: 'Đã thuộc', tone: 'sage', pct: '100%' },
};

export function LevelChip({ level, student }: { level: WordLevel; student?: boolean }) {
  const m = LEVEL_META[level];
  return (
    <span className={cx('chip', m.tone)}>
      <span className="dot" style={{ background: level === 'new' ? 'var(--ink-3)' : level === 'learning' ? 'var(--ochre)' : 'var(--sage)' }} />
      {student ? m.studentLabel : `${m.label} ${m.pct}`}
    </span>
  );
}

export function SpeakButton({ text, size = 16, className }: { text: string; size?: number; className?: string }) {
  return (
    <button
      type="button"
      className={cx('btn ghost icon sm', className)}
      onClick={(e) => {
        e.stopPropagation();
        speak(text, getDB().settings.voice);
      }}
      aria-label={`Nghe phát âm ${text}`}
      title="Nghe phát âm"
    >
      <Volume2 size={size} />
    </button>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function Ring({ pct, size = 150, stroke = 12, color = 'var(--sage)', children }: { pct: number; size?: number; stroke?: number; color?: string; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setShown(pct), 80);
    return () => clearTimeout(t);
  }, [pct]);
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--margin)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown)}
          style={{ transition: 'stroke-dashoffset 1.4s cubic-bezier(0.22,1,0.36,1)' }}
        />
      </svg>
      <b>{children}</b>
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={cx('switch', on && 'on')} onClick={() => onChange(!on)} />;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
