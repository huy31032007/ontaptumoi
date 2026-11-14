import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, CloudRain, Headphones, Library, Music2, Piano, VolumeX, GraduationCap, Check, LogOut } from 'lucide-react';
import { signOut, useSessions } from '../lib/accounts';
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

/** Account menu: who is signed in on this device, quick preview of the class, and "Đổi tài khoản". */
function AccountMenu() {
  const db = useDB();
  const sessions = useSessions();
  const loc = useLocation();
  const seg = segments(loc);
  // identity shown depends on the screen: teacher screens → teacher; a student's own space → that student
  const session =
    seg[0] === 'teacher'
      ? sessions.teacher
      : seg[0] === 's'
        ? sessions.student?.slug === seg[1]
          ? sessions.student
          : (sessions.teacher ?? sessions.student)
        : sessions.last
          ? sessions[sessions.last]
          : null;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  if (!session) return null;
  const go = (to: string) => {
    navigate(to);
    setOpen(false);
  };
  const switchAccount = () => {
    signOut();
    setOpen(false);
    navigate('/', { replace: true });
  };
  const teacher = session.role === 'teacher' ? session.teacher : null;
  const viewing = seg[0] === 's' ? db.students.find((s) => s.slug === seg[1]) : undefined;
  const label = teacher ? teacher.name : session.role === 'student' ? session.name : '';
  const myStudents = teacher ? db.students.filter((s) => s.teacherId === teacher.id) : [];

  return (
    <div className="switcher" ref={ref}>
      <button className="switcher-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        {teacher ? (
          <span className="avatar" style={{ background: 'var(--ink)', width: 28, height: 28 }}>
            <GraduationCap size={15} />
          </span>
        ) : (
          <Avatar name={label} color="var(--accent)" />
        )}
        <span className="hide-sm">{viewing && teacher ? `Xem: ${viewing.name}` : label}</span>
        <ChevronDown size={15} className="faint" />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-label">{teacher ? 'Giáo viên' : 'Học sinh'} · đang đăng nhập trên máy này</div>
          {teacher ? (
            <button className={cx('menu-item', seg[0] === 'teacher' && 'on')} onClick={() => go('/teacher')}>
              <span className="avatar" style={{ background: 'var(--ink)' }}>
                <GraduationCap size={15} />
              </span>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{teacher.name}</div>
                <div className="tiny faint">Mã lớp {teacher.code} · @{teacher.username}</div>
              </div>
              {seg[0] === 'teacher' && <Check size={16} className="faint" />}
            </button>
          ) : (
            session.role === 'student' && (
              <button className="menu-item on" onClick={() => go(`/s/${session.slug}`)}>
                <Avatar name={session.name} color="var(--accent)" />
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{session.name}</div>
                  <div className="tiny faint">
                    Lớp của {session.teacherName} · mã {session.teacherCode}
                  </div>
                </div>
              </button>
            )
          )}
          {teacher && myStudents.length > 0 && (
            <>
              <div className="menu-sep" />
              <div className="menu-label">Xem như học sinh (kiểm thử)</div>
              <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                {myStudents.map((s) => {
                  const p = db.assignments.filter((a) => a.studentId === s.id && a.status === 'pending').length;
                  const d = db.assignments.filter((a) => a.studentId === s.id && a.status === 'in_progress').length;
                  return (
                    <button key={s.id} className={cx('menu-item', viewing?.id === s.id && 'on')} onClick={() => go(`/s/${s.slug}`)}>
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
              </div>
            </>
          )}
          <div className="menu-sep" />
          <button className="menu-item" onClick={switchAccount}>
            <span className="avatar" style={{ background: 'var(--margin)', color: 'var(--ink-2)' }}>
              <LogOut size={15} />
            </span>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Đổi tài khoản</div>
              <div className="tiny faint">Quay lại màn hình chọn vai trò</div>
            </div>
          </button>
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
      <div className="brand" onClick={() => navigate(st ? `/s/${st.slug}` : '/')}>
        <span className="brand-mark">
          <BookOpen size={16} />
        </span>
        Inkwell <small>Sổ tay từ vựng</small>
      </div>
      <div className="topbar-spacer" />
      <SyncPill />
      <AmbientPlayer />
      <AccountMenu />
    </header>
  );
}
