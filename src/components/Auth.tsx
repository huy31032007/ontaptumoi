import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, GraduationCap, KeyRound, Link2, Loader2, LogIn, PenLine, School, UserPlus, Users } from 'lucide-react';
import {
  AccountError,
  CODE_RE,
  changeTeacherCode,
  classRoster,
  enterExistingStudent,
  findTeacherByCode,
  joinClass,
  joinLink,
  normalizeCode,
  sameName,
  suggestCode,
  teacherLogIn,
  teacherSignUp,
  useSessions,
  type ClassInfo,
  type RosterEntry,
  enterLocalDemoTeacher,
} from '../lib/accounts';
import { navigate } from '../lib/router';
import { Modal, copyText, toast } from './ui';
import { cx } from '../lib/utils';

const msg = (e: unknown) => (e instanceof AccountError || e instanceof Error ? e.message : 'Lỗi không xác định.');

// ───────────────────────── Role select (/) ─────────────────────────

export function RoleSelect() {
  return (
    <div className="auth-wrap fade-in">
      <div className="center">
        <div className="eyebrow">Inkwell · Sổ tay từ vựng</div>
        <h1 className="auth-title">Chào mừng! Bạn là ai?</h1>
        <p className="muted">Chọn vai trò để bắt đầu. Thiết bị sẽ ghi nhớ lựa chọn cho lần sau.</p>
      </div>
      <div className="role-grid">
        <button
          className="role-card"
          onClick={() => {
            enterLocalDemoTeacher(); // Local Demo: straight into the demo teacher's dashboard, no login
            navigate('/teacher');
          }}
        >
          <span className="role-ic" style={{ background: 'var(--ink)' }}>
            <GraduationCap size={30} color="var(--page)" />
          </span>
          <b>Tôi là Giáo viên</b>
          <span className="muted small">Tạo tài khoản, lấy mã lớp, giao bài và xem báo cáo</span>
        </button>
        <button className="role-card" onClick={() => navigate('/join')}>
          <span className="role-ic" style={{ background: 'var(--accent)' }}>
            <School size={30} color="#fff" />
          </span>
          <b>Là học sinh</b>
          <span className="muted small">Nhập mã giáo viên để vào lớp và bắt đầu học</span>
        </button>
      </div>
    </div>
  );
}

// ───────────────────────── Teacher sign up / log in ─────────────────────────

export function TeacherAuth() {
  const [tab, setTab] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [login, setLogin] = useState('');
  const [pw, setPw] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');

  useEffect(() => {
    if (tab === 'signup' && !code) void suggestCode().then(setCode).catch(() => undefined);
  }, [tab, code]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      if (tab === 'login') {
        const t = await teacherLogIn(login, pw);
        toast(`Chào ${t.name}! 👋`, 'sage');
      } else {
        const t = await teacherSignUp({ name, login, password: pw, code });
        toast(`Đã tạo tài khoản — mã lớp của bạn là ${t.code}`, 'sage', 4000);
      }
      navigate('/teacher', { replace: true });
    } catch (e2) {
      setErr(msg(e2));
    } finally {
      setBusy(false);
    }
  };
  const codeOk = CODE_RE.test(normalizeCode(code));

  return (
    <div className="auth-wrap fade-in">
      <button className="btn ghost sm" onClick={() => navigate('/')}>
        <ArrowLeft size={15} /> Chọn vai trò
      </button>
      <div className="card auth-card">
        <div className="center mb-16">
          <span className="role-ic" style={{ background: 'var(--ink)', margin: '0 auto 12px' }}>
            <GraduationCap size={26} color="var(--page)" />
          </span>
          <h1 className="auth-title" style={{ fontSize: 28 }}>
            Tài khoản Giáo viên
          </h1>
        </div>
        <div className="seg w-full mb-16" style={{ display: 'flex' }}>
          <button className={cx(tab === 'login' && 'on')} style={{ flex: 1, justifyContent: 'center' }} onClick={() => (setTab('login'), setErr(''))}>
            <LogIn size={15} /> Đăng nhập
          </button>
          <button className={cx(tab === 'signup' && 'on')} style={{ flex: 1, justifyContent: 'center' }} onClick={() => (setTab('signup'), setErr(''))}>
            <UserPlus size={15} /> Tạo tài khoản
          </button>
        </div>
        <form className="stack" onSubmit={submit}>
          {tab === 'signup' && (
            <div className="field">
              <label className="label">Tên giáo viên (học sinh sẽ thấy tên này)</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Thầy Huy" autoFocus required />
            </div>
          )}
          <div className="field">
            <label className="label">Tên đăng nhập hoặc Email</label>
            <input className="input" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="thayhuy" autoComplete="username" autoCapitalize="off" autoFocus={tab === 'login'} required />
          </div>
          <div className="field">
            <label className="label">Mật khẩu {tab === 'signup' && <span className="faint">(ít nhất 6 ký tự)</span>}</label>
            <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={tab === 'login' ? 'current-password' : 'new-password'} required />
          </div>
          {tab === 'signup' && (
            <div className="field">
              <label className="label">Mã Giáo Viên (tự đặt cho dễ nhớ, ví dụ THAYHUY)</label>
              <input className="input code-input" value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} placeholder="GV-6829" maxLength={20} required />
              <div className="hint">
                {codeOk ? (
                  <>
                    Link mời: <code>{joinLink(normalizeCode(code))}</code>
                  </>
                ) : (
                  'Chỉ gồm chữ, số và dấu "-" (3–20 ký tự).'
                )}
              </div>
            </div>
          )}
          {err && <div className="auth-err">{err}</div>}
          <button className="btn primary lg w-full" disabled={busy || (tab === 'signup' && !codeOk)}>
            {busy ? <Loader2 size={18} className="spin" /> : tab === 'login' ? <LogIn size={18} /> : <UserPlus size={18} />}
            {tab === 'login' ? 'Đăng nhập' : 'Tạo tài khoản & vào trang quản lý'}
          </button>
        </form>
        <p className="tiny faint center mt-16">
          Tài khoản mẫu để thử: <b>thayhuy</b> / <b>thayhuy123</b> (mã lớp THAYHUY)
        </p>
      </div>
    </div>
  );
}

// ───────────────────────── Class code card (teacher dashboard) ─────────────────────────

export function ClassCodeCard({ compact }: { compact?: boolean }) {
  const s = useSessions().teacher;
  const [changing, setChanging] = useState(false);
  if (!s) return null;
  const { code } = s.teacher;
  const link = joinLink(code);
  const copy = async (text: string, what: string) => toast((await copyText(text)) ? `Đã copy ${what}` : 'Không copy được', 'sage');
  if (compact) {
    return (
      <button className="code-chip" onClick={() => void copy(code, 'mã lớp')} title="Bấm để copy mã lớp">
        <KeyRound size={13} /> {code}
      </button>
    );
  }
  return (
    <div className="class-code-card mb-24">
      <div className="grow" style={{ minWidth: 220 }}>
        <div className="eyebrow" style={{ color: 'rgba(255,253,249,.7)' }}>
          Mã Giáo Viên · gửi cho học sinh
        </div>
        <div className="class-code">{code}</div>
        <div className="small" style={{ opacity: 0.8, wordBreak: 'break-all' }}>
          <Link2 size={13} style={{ verticalAlign: -2 }} /> {link}
        </div>
      </div>
      <div className="row-wrap">
        <button className="btn" onClick={() => void copy(code, 'mã lớp')}>
          <Copy size={15} /> Copy Mã
        </button>
        <button className="btn primary" onClick={() => void copy(link, 'link mời')}>
          <Link2 size={15} /> Copy Link
        </button>
        <button className="btn ghost sm" style={{ color: 'rgba(255,253,249,.8)' }} onClick={() => setChanging(true)}>
          <PenLine size={14} /> Đổi mã
        </button>
      </div>
      {changing && <ChangeCodeModal teacherId={s.teacher.id} current={code} onClose={() => setChanging(false)} />}
    </div>
  );
}

function ChangeCodeModal({ teacherId, current, onClose }: { teacherId: string; current: string; onClose: () => void }) {
  const [code, setCode] = useState(current);
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      const c = await changeTeacherCode(teacherId, pw, code);
      toast(`Mã lớp mới: ${c} — link cũ sẽ không dùng được nữa`, 'sage', 4000);
      onClose();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Đổi Mã Giáo Viên"
      sub="Học sinh đã vào lớp vẫn giữ nguyên hồ sơ. Chỉ link/mã mời mới thay đổi."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Hủy
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={busy || !CODE_RE.test(normalizeCode(code)) || !pw}>
            {busy && <Loader2 size={15} className="spin" />} Lưu mã mới
          </button>
        </>
      }
    >
      <div className="field">
        <label className="label">Mã mới</label>
        <input className="input code-input" value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} maxLength={20} autoFocus />
      </div>
      <div className="field mt-16">
        <label className="label">Xác nhận bằng mật khẩu</label>
        <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
      </div>
      {err && <div className="auth-err mt-16">{err}</div>}
    </Modal>
  );
}

// ───────────────────────── Student join flow (/join, /join/:code) ─────────────────────────

const GRADES = [6, 7, 8, 9, 10, 11, 12];

export function JoinFlow({ initialCode }: { initialCode?: string }) {
  const [code, setCode] = useState(normalizeCode(initialCode || ''));
  const [cls, setCls] = useState<ClassInfo | null>(null);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  const [grade, setGrade] = useState(0);
  const [forceNew, setForceNew] = useState(false);

  const check = async (raw: string) => {
    setErr('');
    setBusy(true);
    try {
      const found = await findTeacherByCode(raw);
      if (!found) {
        setErr('Không tìm thấy lớp với mã này. Em kiểm tra lại mã giáo viên nhé.');
        setCls(null);
        return;
      }
      setCls(found);
      setRoster(await classRoster(found));
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  // opened from an invite link → code is pre-filled and checked automatically
  useEffect(() => {
    if (initialCode) void check(initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  const twin = useMemo(() => (name.trim().length >= 2 ? roster.find((r) => sameName(r.name, name)) : undefined), [roster, name]);

  const enterExisting = async (r: RosterEntry) => {
    if (!cls) return;
    setBusy(true);
    setErr('');
    try {
      const st = await enterExistingStudent(cls, r.id);
      toast(`Chào mừng ${st.name} quay lại! 👋`, 'sage');
      navigate(`/s/${st.slug}`, { replace: true });
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cls) return;
    if (twin && !forceNew) return;
    if (!grade) {
      setErr('Em chọn Khối/Lớp nhé.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const st = await joinClass(cls, name, grade);
      toast(`Chào mừng ${st.name} vào lớp của ${cls.name}! 🎉`, 'sage', 3500);
      navigate(`/s/${st.slug}`, { replace: true });
    } catch (e2) {
      setErr(msg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap fade-in">
      <button className="btn ghost sm" onClick={() => (cls ? (setCls(null), setErr('')) : navigate('/'))}>
        <ArrowLeft size={15} /> {cls ? 'Nhập mã khác' : 'Chọn vai trò'}
      </button>
      <div className="card auth-card">
        <div className="join-steps">
          <span className={cx(!cls ? 'on' : 'done')}>1 · Mã giáo viên</span>
          <span className={cx(cls ? 'on' : '')}>2 · Thông tin của em</span>
          <span>3 · Vào học</span>
        </div>

        {!cls ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void check(code);
            }}
          >
            <h1 className="auth-title" style={{ fontSize: 26 }}>
              Nhập Mã Giáo Viên
            </h1>
            <p className="muted small">Mã do thầy/cô gửi cho em (không phân biệt chữ hoa, chữ thường).</p>
            <input className="input code-input big" value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} placeholder="THAYHUY" maxLength={20} autoFocus />
            {err && <div className="auth-err">{err}</div>}
            <button className="btn primary lg w-full" disabled={busy || code.length < 3}>
              {busy ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />} Kiểm tra mã
            </button>
          </form>
        ) : (
          <div className="stack">
            <div className="callout sage" style={{ padding: 14 }}>
              <Check size={20} color="var(--sage)" />
              <div className="grow">
                <div className="small muted">Em đang vào lớp của</div>
                <b className="serif" style={{ fontSize: 22 }}>
                  {cls.name}
                </b>
                <span className="chip" style={{ marginLeft: 8 }}>
                  {cls.code}
                </span>
              </div>
            </div>

            {roster.length > 0 && (
              <details className="roster" open={roster.length <= 8}>
                <summary>
                  <Users size={15} /> Em đã có hồ sơ trong lớp? Chọn tên của em ({roster.length})
                </summary>
                <div className="roster-list">
                  {roster.map((r) => (
                    <button key={r.id} className="roster-item" onClick={() => void enterExisting(r)} disabled={busy}>
                      <b>{r.name}</b>
                      <span className="tiny faint">Lớp {r.grade}</span>
                    </button>
                  ))}
                </div>
              </details>
            )}

            <form className="stack" onSubmit={(e) => void join(e)}>
              <div className="small" style={{ fontWeight: 650 }}>
                Lần đầu vào lớp? Điền thông tin của em:
              </div>
              <div className="field">
                <label className="label">Họ và tên</label>
                <input className="input" value={name} onChange={(e) => (setName(e.target.value), setForceNew(false))} placeholder="Nguyễn Minh Anh" autoFocus />
              </div>
              {twin && !forceNew && (
                <div className="callout coral" style={{ padding: 12 }}>
                  <div className="grow small">
                    Lớp đã có bạn tên <b>{twin.name}</b> (Lớp {twin.grade}). Có phải em không?
                  </div>
                  <button type="button" className="btn sm dark" onClick={() => void enterExisting(twin)}>
                    Đúng, vào hồ sơ của em
                  </button>
                  <button type="button" className="btn sm" onClick={() => setForceNew(true)}>
                    Không, em là bạn khác
                  </button>
                </div>
              )}
              <div className="field">
                <label className="label">Khối / Lớp</label>
                <div className="grade-grid">
                  {GRADES.map((g) => (
                    <button type="button" key={g} className={cx('grade-btn', grade === g && 'on')} onClick={() => setGrade(g)}>
                      Lớp {g}
                    </button>
                  ))}
                </div>
              </div>
              {err && <div className="auth-err">{err}</div>}
              <button className="btn primary lg w-full" disabled={busy || name.trim().length < 2 || !grade || (!!twin && !forceNew)}>
                {busy ? <Loader2 size={18} className="spin" /> : <Check size={18} />} Xác nhận tham gia lớp
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
