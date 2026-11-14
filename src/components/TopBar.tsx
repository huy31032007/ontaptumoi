import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, CloudRain, Headphones, Library, Music2, Piano, VolumeX, GraduationCap, Check } from 'lucide-react';
import { useDB } from '../lib/store';
import { navigate, segments, useLocation } from '../lib/router';
import { updateSettings } from '../lib/actions';
import { audio } from '../lib/audio';
import type { AmbientMode } from '../lib/types';
import { Avatar } from './ui';
import { SyncPill } from './SyncUI';
import { cx } from '../lib/utils';

function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOut();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onOut();
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      document.removeEventListener('keydown', k);
    };
  }, [ref, onOut, active]);
}

/** Quick View Switcher — jump between teacher view and each student's private link in one click. */
function QuickSwitcher() {
  const db = useDB();
  const loc = useLocation();
  const seg = segments(loc);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  const currentStudent = seg[0] === 's' ? db.students.find((s) => s.slug === seg[1]) : undefined;
  const isTeacher = seg[0] === 'teacher' || seg.length === 0;

  const pendingOf = (id: string) => db.assignments.filter((a) => a.studentId === id && a.status === 'pending').length;
  const doingOf = (id: string) => db.assignments.filter((a) => a.studentId === id && a.status === 'in_progress').length;

  return (
    <div className="switcher" ref={ref}>
      <button className="switcher-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        {currentStudent ? (
          <Avatar name={currentStudent.name} color={currentStudent.color} />
        ) : (
          <span className="avatar" style={{ background: 'var(--ink)', width: 28, height: 28 }}>
            <GraduationCap size={15} />
          </span>
        )}
        <span className="hide-sm">{currentStudent ? currentStudent.name : 'Giáo viên'}</span>
        <ChevronDown size={15} className="faint" />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-label">Chuyển nhanh góc nhìn</div>
          <button
            className={cx('menu-item', isTeacher && 'on')}
            onClick={() => {
              navigate('/teacher');
              setOpen(false);
            }}
          >
            <span className="avatar" style={{ background: 'var(--ink)' }}>
              <GraduationCap size={15} />
            </span>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Giao diện Giáo viên</div>
              <div className="tiny faint">Kho học liệu · Giao bài · Analytics</div>
            </div>
            {isTeacher && <Check size={16} className="faint" />}
          </button>
          <div className="menu-sep" />
          <div className="menu-label">Link của từng học sinh</div>
          {db.students.map((s) => {
            const p = pendingOf(s.id);
            const d = doingOf(s.id);
            return (
              <button
                key={s.id}
                className={cx('menu-item', currentStudent?.id === s.id && 'on')}
                onClick={() => {
                  navigate(`/s/${s.slug}`);
                  setOpen(false);
                }}
              >
                <Avatar name={s.name} color={s.color} />
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{s.name}</div>
                  <div className="tiny faint">/s/{s.slug} · Lớp {s.grade}</div>
                </div>
                {p > 0 && <span className="chip accent">{p} mới</span>}
                {d > 0 && (
                  <span className="chip ochre">
                    <span className="dot live" /> đang làm
                  </span>
                )}
              </button>
            );
          })}
          {db.students.length === 0 && <div className="small faint" style={{ padding: '6px 10px' }}>Chưa có học sinh nào.</div>}
        </div>
      )}
    </div>
  );
}

const MODES: { id: AmbientMode; label: string; icon: React.ReactNode }[] = [
  { id: 'piano', label: 'Warm Piano', icon: <Piano size={14} /> },
  { id: 'rain', label: 'Soft Rain', icon: <CloudRain size={14} /> },
  { id: 'library', label: 'Library', icon: <Library size={14} /> },
];

/** Ambient Focus Player — procedural, default volume 15 %. */
export function AmbientPlayer() {
  const db = useDB();
  const { on, volume, mode } = db.settings.ambient;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);

  // keep the audio engine in sync; browsers need a user gesture before sound can start
  useEffect(() => {
    if (!on) {
      audio.setAmbient(false, mode, volume);
      return;
    }
    audio.setAmbient(true, mode, volume);
    const kick = () => audio.setAmbient(true, mode, volume);
    window.addEventListener('pointerdown', kick, { once: true });
    window.addEventListener('keydown', kick, { once: true });
    return () => {
      window.removeEventListener('pointerdown', kick);
      window.removeEventListener('keydown', kick);
    };
  }, [on, mode, volume]);

  const set = (patch: Partial<typeof db.settings.ambient>) => updateSettings({ ambient: { ...db.settings.ambient, ...patch } });

  return (
    <div className="ambient" ref={ref}>
      <button
        className={cx('btn sm', on && 'dark')}
        onClick={() => setOpen((o) => !o)}
        aria-label="Nhạc nền tập trung"
        title="Nhạc nền tập trung"
      >
        {on ? (
          <span className="eq" aria-hidden>
            <i style={{ background: 'var(--page)' }} />
            <i style={{ background: 'var(--page)' }} />
            <i style={{ background: 'var(--page)' }} />
          </span>
        ) : (
          <Headphones size={15} />
        )}
        <span className="hide-sm">{on ? MODES.find((m) => m.id === mode)?.label : 'Nhạc nền'}</span>
      </button>
      {open && (
        <div className="menu ambient-panel">
          <div className="between mb-16">
            <div>
              <div style={{ fontWeight: 650 }} className="row">
                <Music2 size={16} /> Ambient Focus
              </div>
              <div className="tiny faint">Âm thanh dịu nhẹ giúp tập trung</div>
            </div>
            <button className={cx('switch', on && 'on')} role="switch" aria-checked={on} onClick={() => set({ on: !on })} aria-label="Bật/tắt nhạc nền" />
          </div>
          <div className="seg mb-16">
            {MODES.map((m) => (
              <button key={m.id} className={cx(mode === m.id && 'on')} onClick={() => set({ mode: m.id, on: true })}>
                {m.icon}
                {m.label.replace('Warm ', '').replace('Soft ', '')}
              </button>
            ))}
          </div>
          <div className="row">
            <VolumeX size={15} className="faint" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => set({ volume: Number(e.target.value) })}
              aria-label="Âm lượng"
            />
            <span className="tiny faint nowrap" style={{ width: 34, textAlign: 'right' }}>
              {Math.round(volume * 100)}%
            </span>
          </div>
          <div className="divider" />
          <label className="check small">
            <input type="checkbox" checked={db.settings.sfx} onChange={(e) => updateSettings({ sfx: e.target.checked })} />
            Âm thanh phản hồi khi trả lời
          </label>
          <label className="check small mt-8">
            <input type="checkbox" checked={db.settings.autoSpeak} onChange={(e) => updateSettings({ autoSpeak: e.target.checked })} />
            Tự động đọc từ vựng
          </label>
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const loc = useLocation();
  const seg = segments(loc);
  const db = useDB();
  const st = seg[0] === 's' ? db.students.find((s) => s.slug === seg[1]) : undefined;
  return (
    <header className="topbar">
      <div className="brand" onClick={() => navigate(st ? `/s/${st.slug}` : '/teacher')}>
        <span className="brand-mark">
          <BookOpen size={16} />
        </span>
        Inkwell <small>Sổ tay từ vựng</small>
      </div>
      <div className="topbar-spacer" />
      <SyncPill />
      <AmbientPlayer />
      <QuickSwitcher />
    </header>
  );
}
