import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookMarked,
  Bot,
  CheckCircle2,
  Database,
  Download,
  KeyRound,
  LayoutDashboard,
  Library,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  Settings as SettingsIcon,
  Upload,
  Users,
  Volume2,
  Zap,
  ClipboardCheck,
} from 'lucide-react';
import { activityFeed, exportData, importData, resetToSeed, studentWordPool, useDB, weakWords } from '../lib/store';
import { createStudent, updateSettings } from '../lib/actions';
import { navigate, query, segments, useLocation, studentLink } from '../lib/router';
import { describeApiError, testApiKey } from '../lib/ai';
import { speak } from '../lib/audio';
import { Avatar, Empty, Modal, confirmDialog, copyText, toast } from '../components/ui';
import { VocabBank } from '../components/VocabBank';
import { WordEditor } from '../components/WordEditor';
import { MasterBank, UnitPage } from './MasterBank';
import { StudentProfile, StatusChip } from './StudentProfile';
import type { Word } from '../lib/types';
import { cx, timeAgo } from '../lib/utils';
import { SeedButton, SeedCard, SetupGuide } from '../components/SyncUI';
import { useSyncStatus } from '../lib/sync';
import { supabaseProjectRef } from '../lib/supabase';
import { deleteWord } from '../lib/actions';
import { changeTeacherPassword, getTeacherSession } from '../lib/accounts';
import { DEMO_TEACHER } from '../lib/seed';
import { ClassCodeCard } from '../components/Auth';
import type { Student } from '../lib/types';

export function TeacherApp() {
  const loc = useLocation();
  const seg = segments(loc);
  const q = query(loc);
  const db = useDB();
  const section = seg[1] || 'overview';
  const live = db.assignments.filter((a) => a.status === 'in_progress').length;
  useNewStudentAlerts(db.students);

  const nav = [
    { id: 'overview', label: 'Tổng quan', icon: <LayoutDashboard size={17} />, to: '/teacher' },
    { id: 'bank', label: 'Kho Học Liệu', icon: <Library size={17} />, to: '/teacher/bank', match: ['bank', 'unit'] },
    { id: 'students', label: 'Học sinh', icon: <Users size={17} />, to: '/teacher/students', count: db.students.length },
    { id: 'vocab', label: 'Kho Từ Vựng', icon: <BookMarked size={17} />, to: '/teacher/vocab', count: db.words.length },
    { id: 'settings', label: 'Cài đặt', icon: <SettingsIcon size={17} />, to: '/teacher/settings' },
  ];

  let content: React.ReactNode;
  if (section === 'bank') content = <MasterBank grade={Number(q.get('grade')) || undefined} />;
  else if (section === 'unit' && seg[2]) content = <UnitPage key={seg[2]} unitId={seg[2]} tab={q.get('tab') || 'vocab'} />;
  else if (section === 'students' && seg[2]) content = <StudentProfile key={seg[2]} id={seg[2]} tab={q.get('tab') || 'overview'} />;
  else if (section === 'students') content = <StudentsList />;
  else if (section === 'vocab') content = <VocabPage />;
  else if (section === 'settings') content = <SettingsPage />;
  else content = <Overview />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-label">Giáo viên</div>
        <ClassCodeCard compact />
        {nav.map((n) => {
          const active = (n.match || [n.id]).includes(section) || (n.id === 'overview' && section === 'overview');
          return (
            <button key={n.id} className={cx('nav-item', active && 'active')} onClick={() => navigate(n.to)}>
              {n.icon}
              {n.label}
              {n.count !== undefined && <span className="count">{n.count}</span>}
            </button>
          );
        })}
        <div className="sidebar-students">
          <div className="sidebar-label" style={{ marginTop: 24 }}>
            Học sinh {live > 0 && <span className="chip ochre" style={{ marginLeft: 6 }}>{live} đang làm</span>}
          </div>
          {db.students.map((s) => {
            const doing = db.assignments.some((a) => a.studentId === s.id && a.status === 'in_progress');
            return (
              <button key={s.id} className={cx('nav-item', seg[2] === s.id && 'active')} onClick={() => navigate(`/teacher/students/${s.id}`)}>
                <Avatar name={s.name} color={s.color} />
                <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.name}
                </span>
                {doing && <span className="dot live" />}
              </button>
            );
          })}
        </div>
      </aside>
      <main className="main">{content}</main>
    </div>
  );
}

function Overview() {
  const db = useDB();
  const pending = db.assignments.filter((a) => a.status === 'pending');
  const doing = db.assignments.filter((a) => a.status === 'in_progress');
  const done = db.assignments.filter((a) => a.status === 'completed');
  const studentName = (id: string) => db.students.find((s) => s.id === id)?.name || 'Học sinh';
  return (
    <div className="fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow">Bảng điều khiển</div>
          <h1 className="page-title">Chào {teacherName()} 👋</h1>
          <p className="page-sub">Theo dõi tiến độ, giao bài và xem phân tích của từng học sinh theo thời gian thực.</p>
        </div>
        <button className="btn primary" onClick={() => navigate('/teacher/students?new=1')}>
          <Plus size={16} /> Thêm học sinh
        </button>
      </div>
      <ClassCodeCard />
      <SeedCard />
      <div className="grid grid-4 mb-24">
        <div className="card stat">
          <div className="stat-value">{db.students.length}</div>
          <div className="stat-label">Học sinh</div>
        </div>
        <div className="card stat">
          <div className="stat-value">{db.units.length}</div>
          <div className="stat-label">Unit trong Kho Chung</div>
        </div>
        <div className="card stat">
          <div className="stat-value" style={{ color: 'var(--ochre)' }}>
            {doing.length + pending.length}
          </div>
          <div className="stat-label">
            Bài đang mở ({pending.length} chờ nhận · {doing.length} đang làm)
          </div>
        </div>
        <div className="card stat">
          <div className="stat-value" style={{ color: 'var(--sage)' }}>
            {done.length}
          </div>
          <div className="stat-label">Bài đã hoàn thành 100%</div>
        </div>
      </div>
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          {db.students.map((s) => {
            const pool = studentWordPool(db, s);
            const st = db.stats[s.id] || {};
            const mastered = pool.filter((w) => st[w.id]?.level === 'mastered').length;
            const learning = pool.filter((w) => st[w.id]?.level === 'learning').length;
            const weak = weakWords(db, s).length;
            const open = db.assignments.filter((a) => a.studentId === s.id && a.status !== 'completed');
            return (
              <div key={s.id} className="card hoverable" onClick={() => navigate(`/teacher/students/${s.id}`)}>
                <div className="between">
                  <div className="row">
                    <Avatar name={s.name} color={s.color} />
                    <div>
                      <div style={{ fontWeight: 650 }}>{s.name}</div>
                      <div className="tiny faint">
                        Lớp {s.grade} · {pool.length} từ
                      </div>
                    </div>
                  </div>
                  <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                    {open.map((a) => (
                      <StatusChip key={a.id} a={a} />
                    ))}
                  </div>
                </div>
                <div className="stack-bar mt-16">
                  <i style={{ width: `${(mastered / Math.max(1, pool.length)) * 100}%`, background: 'var(--sage)' }} />
                  <i style={{ width: `${(learning / Math.max(1, pool.length)) * 100}%`, background: 'var(--ochre)' }} />
                </div>
                <div className="between mt-8">
                  <span className="tiny faint">
                    {mastered} đã thuộc · {learning} đang học · {pool.length - mastered - learning} chưa học
                  </span>
                  {weak > 0 && (
                    <span className="chip coral">
                      <Zap size={11} /> {weak} từ hay sai
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {db.students.length === 0 && (
            <div className="card">
              <Empty icon={<Users size={24} />} title="Chưa có học sinh">
                Gửi Mã Giáo Viên cho học sinh để các em tự vào lớp.
              </Empty>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-title">
            <Activity size={18} /> Hoạt động gần đây
          </div>
          <div className="stack mt-16" style={{ gap: 14 }}>
            {activityFeed(db).map((e) => {
              const s = db.students.find((x) => x.id === e.studentId);
              return (
                <div key={e.id} className="row" style={{ alignItems: 'flex-start' }}>
                  <span
                    className="avatar"
                    style={{
                      width: 30,
                      height: 30,
                      background: e.kind === 'completed' ? 'var(--sage)' : e.kind === 'accepted' ? 'var(--ochre)' : e.kind === 'assigned' ? 'var(--accent)' : 'var(--ink-3)',
                    }}
                  >
                    {e.kind === 'completed' ? <CheckCircle2 size={15} /> : e.kind === 'accepted' ? <ClipboardCheck size={15} /> : <Send size={14} />}
                  </span>
                  <div className="grow">
                    <div className="small">
                      <b>{s?.name || studentName(e.studentId)}</b> — {e.text}
                    </div>
                    <div className="tiny faint">{timeAgo(e.at)}</div>
                  </div>
                </div>
              );
            })}
            {db.assignments.length === 0 && <p className="small faint">Chưa có hoạt động.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

function StudentsList() {
  const db = useDB();
  const loc = useLocation();
  const [creating, setCreating] = useState(query(loc).get('new') === '1');
  return (
    <div className="fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow">Lớp của bạn</div>
          <h1 className="page-title">Học sinh</h1>
          <p className="page-sub">Học sinh tự vào lớp bằng Mã Giáo Viên (hoặc link mời). Mỗi em có thêm link riêng cố định để vào thẳng không gian học tập.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>
          <Plus size={16} /> Thêm học sinh
        </button>
      </div>
      <ClassCodeCard />
      <div className="grid grid-3">
        {db.students
          .slice()
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((s) => {
          const link = studentLink(s.slug);
          const isNew = s.joinedVia === 'code' && Date.now() - s.createdAt < 24 * 3600e3;
          const pending = db.assignments.filter((a) => a.studentId === s.id && a.status === 'pending').length;
          const doing = db.assignments.filter((a) => a.studentId === s.id && a.status === 'in_progress').length;
          return (
            <div key={s.id} className="card hoverable" onClick={() => navigate(`/teacher/students/${s.id}`)}>
              <div className="row">
                <Avatar name={s.name} color={s.color} size="lg" />
                <div className="grow">
                  <div className="serif" style={{ fontSize: 20, fontWeight: 600 }}>
                    {s.name}
                  </div>
                  <div className="row-wrap mt-8">
                    <span className="chip ink">Lớp {s.grade}</span>
                    {isNew && <span className="chip new">Mới vào lớp</span>}
                    {s.joinedVia === 'code' && !isNew && <span className="chip">tự vào bằng mã</span>}
                    {pending > 0 && <span className="chip accent">{pending} chờ nhận</span>}
                    {doing > 0 && (
                      <span className="chip ochre">
                        <span className="dot live" /> đang làm
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="divider" />
              <div className="between">
                <span className="tiny faint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  /s/{s.slug}
                </span>
                <button
                  className="btn sm"
                  onClick={async (e) => {
                    e.stopPropagation();
                    const ok = await copyText(link);
                    toast(ok ? `Đã copy link của ${s.name}` : 'Không copy được', ok ? 'sage' : 'coral');
                  }}
                >
                  Copy Link
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {db.students.length === 0 && (
        <div className="card">
          <Empty icon={<Users size={24} />} title="Chưa có học sinh nào">
            Gửi Mã Giáo Viên hoặc link mời ở trên cho học sinh — các em vào lớp là tên sẽ hiện ở đây ngay lập tức.
          </Empty>
        </div>
      )}
      {creating && <CreateStudent onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateStudent({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [grade, setGrade] = useState(8);
  const db = useDB();
  const n = db.units.filter((u) => u.grade === grade).length;
  const submit = () => {
    if (!name.trim()) return toast('Hãy nhập tên học sinh', 'coral');
    const st = createStudent(name, grade, { teacherId: getTeacherSession()?.teacher.id ?? null });
    toast(`Đã tạo hồ sơ ${st.name} — link: /s/${st.slug}`, 'sage', 3500);
    onClose();
    navigate(`/teacher/students/${st.id}`);
  };
  return (
    <Modal
      title="Thêm học sinh"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Hủy
          </button>
          <button className="btn primary" onClick={submit}>
            Tạo hồ sơ
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="field">
          <label className="label">Tên học sinh</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Phạm Khánh Linh" autoFocus />
        </div>
        <div className="field mt-16">
          <label className="label">Khối / Lớp</label>
          <select className="select" value={grade} onChange={(e) => setGrade(Number(e.target.value))}>
            {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => (
              <option key={g} value={g}>
                Lớp {g}
              </option>
            ))}
          </select>
          <div className="hint">Hệ thống sẽ tự gắn {n} Unit của Lớp {grade} — có thể chỉnh lại trong tab “Học liệu”.</div>
        </div>
      </form>
    </Modal>
  );
}

function VocabPage() {
  const db = useDB();
  const [studentId, setStudentId] = useState('');
  const [editing, setEditing] = useState<Word | null>(null);
  const student = db.students.find((s) => s.id === studentId);
  const words = useMemo(() => (student ? studentWordPool(db, student) : db.words), [db, student]);
  return (
    <div className="fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow">Vocabulary Bank</div>
          <h1 className="page-title">Kho Từ Vựng</h1>
          <p className="page-sub">Tìm kiếm tức thời, lọc theo Unit · Chủ đề · Loại từ · Mức độ thuộc.</p>
        </div>
        <div className="field" style={{ minWidth: 240 }}>
          <label className="label">Xem mức độ thuộc của</label>
          <select className="select" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            <option value="">— Toàn bộ kho (không theo học sinh) —</option>
            {db.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · Lớp {s.grade}
              </option>
            ))}
          </select>
        </div>
      </div>
      <VocabBank
        key={studentId}
        words={words}
        units={db.units}
        stats={student ? db.stats[student.id] || {} : undefined}
        onEdit={(w) => (isOwnWord(db, w) ? setEditing(w) : toast('Từ trong kho mẫu dùng chung chỉ xem được — không sửa/xóa.', 'ink', 3500))}
        onDelete={async (w) => {
          if (!isOwnWord(db, w)) return toast('Từ trong kho mẫu dùng chung chỉ xem được — không sửa/xóa.', 'ink', 3500);
          if (await confirmDialog(`Xóa từ “${w.word}”?`, 'Từ sẽ bị gỡ khỏi kho và các bài tập chưa hoàn thành.', 'Xóa từ')) {
            deleteWord(w.id);
            toast('Đã xóa từ');
          }
        }}
      />
      {editing && <WordEditor word={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (mặc định · chất lượng cao)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (nhanh, tiết kiệm)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (rẻ nhất)' },
];

function CloudCard() {
  const sync = useSyncStatus();
  const [guide, setGuide] = useState(false);
  return (
    <div className="card">
      <div className="card-title">
        <Database size={18} /> Supabase (đồng bộ đám mây)
      </div>
      {sync.mode === 'cloud' ? (
        <>
          <p className="card-sub">
            Đang kết nối project <code>{supabaseProjectRef}</code> · Realtime: <b>{sync.realtime === 'live' ? 'đang hoạt động' : sync.realtime}</b>
            {sync.pending ? ` · ${sync.pending} thay đổi chờ lưu` : ' · mọi thay đổi đã được lưu'}
          </p>
          {sync.error && <p className="small mt-8" style={{ color: 'var(--coral)' }}>{sync.error}</p>}
          <div className="row-wrap mt-16">
            {getTeacherSession()?.teacher.id === DEMO_TEACHER.id ? (
              <SeedButton label="Nạp (bổ sung) dữ liệu mẫu lên Supabase" />
            ) : (
              <span className="tiny faint">Dữ liệu mẫu thuộc lớp THAYHUY — chỉ tài khoản mẫu mới nạp lại được.</span>
            )}
          </div>
          <p className="tiny faint mt-8">Nạp mẫu chỉ thêm/cập nhật các dòng mẫu, không xóa dữ liệu bạn đã tạo.</p>
        </>
      ) : (
        <>
          <p className="card-sub">Đang ở Chế độ Local Demo. Điền VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY vào file .env để dùng PostgreSQL + Realtime trên nhiều thiết bị.</p>
          <button className="btn mt-16" onClick={() => setGuide(true)}>
            Xem hướng dẫn kết nối
          </button>
          {guide && <SetupGuide onClose={() => setGuide(false)} />}
        </>
      )}
    </div>
  );
}

function SettingsPage() {
  const db = useDB();
  const sync = useSyncStatus();
  const [key, setKey] = useState(db.settings.apiKey);
  const [testing, setTesting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const saveKey = () => {
    updateSettings({ apiKey: key.trim() });
    toast(key.trim() ? 'Đã lưu API key' : 'Đã xóa API key — dùng Smart Local AI', 'sage');
  };
  const test = async () => {
    if (!key.trim()) return toast('Hãy nhập API key trước', 'coral');
    setTesting(true);
    try {
      await testApiKey(key.trim(), db.settings.model);
      updateSettings({ apiKey: key.trim() });
      toast('Kết nối Claude thành công ✓ — đã lưu key', 'sage');
    } catch (e) {
      toast(describeApiError(e), 'coral', 4500);
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow">Cài đặt</div>
          <h1 className="page-title">Cài đặt hệ thống</h1>
        </div>
      </div>
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-title">
            <Bot size={18} /> Claude API
          </div>
          <p className="card-sub">Dùng để chuẩn hóa & làm giàu từ vựng (từ loại, IPA, nghĩa, câu khuyết từ, đáp án nhiễu) và đọc file .docx khó.</p>
          <div className="field mt-16">
            <label className="label">API key</label>
            <div className="row">
              <div className="search grow">
                <KeyRound size={16} />
                <input className="input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" />
              </div>
              <button className="btn" onClick={saveKey}>
                Lưu
              </button>
            </div>
            <div className="hint">Key chỉ được lưu trong trình duyệt này (localStorage) và gửi trực tiếp tới api.anthropic.com. Không có trong file xuất dữ liệu.</div>
          </div>
          <div className="field mt-16">
            <label className="label">Model</label>
            <select className="select" value={db.settings.model} onChange={(e) => updateSettings({ model: e.target.value })}>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="row mt-16">
            <button className="btn dark" onClick={() => void test()} disabled={testing}>
              {testing ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />} Kiểm tra kết nối
            </button>
            <span className={cx('chip', db.settings.apiKey ? 'sage' : 'blue')}>{db.settings.apiKey ? 'Đang dùng Claude' : 'Đang dùng Smart Local AI'}</span>
          </div>
          <div className="divider" />
          <p className="small muted">
            <b>Smart Local AI Fallback</b>: khi chưa có key (hoặc API lỗi), hệ thống tự điền dữ liệu bằng từ điển offline + kho từ sẵn có + từ điển mở
            dictionaryapi.dev, tự sinh câu khuyết từ, gợi ý chữ cái và đáp án nhiễu cùng từ loại — web luôn hoạt động trơn tru.
          </p>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-title">
              <Volume2 size={18} /> Phát âm
            </div>
            <div className="seg mt-16">
              <button className={cx(db.settings.voice === 'en-US' && 'on')} onClick={() => updateSettings({ voice: 'en-US' })}>
                🇺🇸 Anh-Mỹ
              </button>
              <button className={cx(db.settings.voice === 'en-GB' && 'on')} onClick={() => updateSettings({ voice: 'en-GB' })}>
                🇬🇧 Anh-Anh
              </button>
            </div>
            <div className="row mt-16">
              <button className="btn sm" onClick={() => speak('sustainable environment', db.settings.voice)}>
                <Volume2 size={14} /> Nghe thử
              </button>
              <label className="check small">
                <input type="checkbox" checked={db.settings.autoSpeak} onChange={(e) => updateSettings({ autoSpeak: e.target.checked })} /> Tự động đọc
              </label>
              <label className="check small">
                <input type="checkbox" checked={db.settings.sfx} onChange={(e) => updateSettings({ sfx: e.target.checked })} /> Âm thanh phản hồi
              </label>
            </div>
          </div>
          <PasswordCard />
          <CloudCard />
          <div className="card">
            <div className="card-title">
              <Database size={18} /> Dữ liệu
            </div>
            <p className="card-sub">
              {sync.mode === 'cloud'
                ? 'Dữ liệu được lưu trên Supabase PostgreSQL và đồng bộ Realtime giữa mọi thiết bị. Xuất file để sao lưu; nhập file sẽ ghi đè dữ liệu trên Supabase.'
                : 'Chế độ Local Demo lưu dữ liệu trong trình duyệt. Link học sinh chỉ hoạt động trên cùng trình duyệt — kết nối Supabase để dùng trên nhiều thiết bị.'}
            </p>
            <div className="row-wrap mt-16">
              <button
                className="btn"
                onClick={() => {
                  const blob = new Blob([exportData()], { type: 'application/json' });
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = `inkwell-data-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                }}
              >
                <Download size={16} /> Xuất dữ liệu
              </button>
              {sync.mode === 'local' && (
                <button className="btn" onClick={() => fileRef.current?.click()}>
                  <Upload size={16} /> Nhập dữ liệu
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (sync.mode === 'cloud' && !(await confirmDialog('Nhập file và ghi đè Supabase?', 'Toàn bộ dữ liệu trên Supabase sẽ được thay bằng nội dung file (các dòng không có trong file sẽ bị xóa).', 'Nhập & ghi đè'))) {
                    e.target.value = '';
                    return;
                  }
                  const ok = importData(await f.text());
                  toast(ok ? 'Đã nhập dữ liệu' : 'File không hợp lệ', ok ? 'sage' : 'coral');
                  e.target.value = '';
                }}
              />
              {sync.mode === 'local' && (
              <button
                className="btn danger"
                onClick={async () => {
                  if (
                    await confirmDialog(
                      'Khôi phục dữ liệu mẫu?',
                      sync.mode === 'cloud'
                        ? 'TOÀN BỘ dữ liệu trên Supabase (học sinh, Unit, bài tập, tiến độ) sẽ bị xóa và thay bằng dữ liệu mẫu. Không thể hoàn tác.'
                        : 'Mọi thay đổi (học sinh, Unit, bài tập, tiến độ) sẽ bị thay bằng dữ liệu mẫu ban đầu. API key được giữ lại.',
                      'Khôi phục',
                    )
                  ) {
                    resetToSeed();
                    toast('Đã khôi phục dữ liệu mẫu', 'sage');
                  }
                }}
              >
                <RotateCcw size={16} /> Khôi phục dữ liệu mẫu
              </button>
              )}
            </div>
            {sync.mode === 'cloud' && (
              <p className="tiny faint mt-8">Trên Supabase, nhập file và khôi phục dữ liệu mẫu bị tắt vì sẽ ảnh hưởng tới lớp của các giáo viên khác.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}


function teacherName() {
  return getTeacherSession()?.teacher.name ?? 'thầy/cô';
}

/** Realtime: a student who just joined with the class code → toast on the teacher dashboard. */
function useNewStudentAlerts(students: Student[]) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(students.map((s) => s.id)); // don't alert for the existing class on first load
      return;
    }
    for (const s of students) {
      if (seen.current.has(s.id)) continue;
      seen.current.add(s.id);
      // only real "just joined" events (not students that merely appear after a scope reload)
      if (s.joinedVia === 'code' && Date.now() - s.createdAt < 2 * 60_000) toast(`🎉 Học sinh mới vào lớp: ${s.name} (Lớp ${s.grade}) — có thể giao bài ngay`, 'sage', 6000);
    }
  }, [students]);
}

/** Words a teacher may edit: personal words of their students, or words in units they own (not the shared library). */
function isOwnWord(d: { units: { id: string; teacherId?: string | null }[] }, w: Word) {
  if (w.ownerStudentId) return true;
  return !!d.units.find((u) => u.id === w.unitId)?.teacherId;
}

function PasswordCard() {
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState(false);
  const ses = getTeacherSession();
  if (!ses) return null;
  const save = async () => {
    setBusy(true);
    try {
      await changeTeacherPassword(ses.teacher.id, oldPw, newPw);
      toast('Đã đổi mật khẩu', 'sage');
      setOldPw('');
      setNewPw('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Không đổi được mật khẩu', 'coral', 4000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <div className="card-title">
        <KeyRound size={18} /> Tài khoản · {ses.teacher.name}
      </div>
      <p className="card-sub">
        Đăng nhập: <b>{ses.teacher.username}</b> · Mã lớp <b>{ses.teacher.code}</b>
        {ses.teacher.id === DEMO_TEACHER.id && ' · ⚠️ tài khoản mẫu có mật khẩu công khai — hãy đổi mật khẩu khi dùng thật.'}
      </p>
      <div className="grid grid-2 mt-16">
        <input className="input" type="password" placeholder="Mật khẩu hiện tại" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoComplete="current-password" />
        <input className="input" type="password" placeholder="Mật khẩu mới (≥ 6 ký tự)" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
      </div>
      <button className="btn mt-16" disabled={busy || !oldPw || newPw.length < 6} onClick={() => void save()}>
        Đổi mật khẩu
      </button>
    </div>
  );
}
