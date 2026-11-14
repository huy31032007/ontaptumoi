import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  Check,
  ClipboardList,
  Gift,
  GraduationCap,
  Layers,
  PlayCircle,
  Repeat,
  Sparkles,
  Star,
  Trophy,
  UserX,
} from 'lucide-react';
import type { Assignment, AssignmentResult, Mode, RunPlan, RunState, Student, Unit, Word } from '../lib/types';
import { MODE_META } from '../lib/types';
import { getDB, studentWordPool, useDB } from '../lib/store';
import { acceptAssignment, completeAssignment, endPractice, markScoringStarted, markSeen, practiceKey, rebuildRun, startPractice } from '../lib/actions';
import { navigate, segments, useLocation } from '../lib/router';
import { finalize, progress } from '../lib/engine';
import { renderMarkdown } from '../lib/markdown';
import { getSessions, signOut, useSessions } from '../lib/accounts';
import { Empty, Switch, toast } from '../components/ui';
import { VocabBank } from '../components/VocabBank';
import { RunPlayer } from '../run/RunPlayer';
import { DoneScreen } from '../run/DoneScreen';
import { cx, fmtDuration, liveStreak, timeAgo } from '../lib/utils';

export function StudentApp() {
  const loc = useLocation();
  const seg = segments(loc);
  const db = useDB();
  const student = db.students.find((s) => s.slug === seg[1]);

  if (!student) {
    return (
      <div className="not-found">
        <div>
          <div className="empty-icon" style={{ width: 72, height: 72 }}>
            <UserX size={30} />
          </div>
          <h1 className="serif" style={{ fontSize: 30, fontWeight: 500 }}>
            Không tìm thấy không gian học tập
          </h1>
          <p className="muted mt-8">Link “/s/{seg[1]}” không tồn tại hoặc đã được đổi. Em có thể vào lại lớp bằng Mã Giáo Viên và chọn tên của mình.</p>
          <div className="row-wrap mt-24" style={{ justifyContent: 'center' }}>
            <button
              className="btn primary"
              onClick={() => {
                // forget a remembered link that no longer works, so "/" doesn't keep sending the student here
                if (getSessions().student?.slug === seg[1]) signOut('student');
                navigate('/join');
              }}
            >
              <ArrowRight size={16} /> Vào lớp bằng Mã Giáo Viên
            </button>
            <button className="btn" onClick={() => navigate('/teacher')}>
              <GraduationCap size={16} /> Giao diện giáo viên
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sub = seg[2] || 'home';
  if (sub === 'task' && seg[3]) return <TaskPage key={seg[3]} student={student} id={seg[3]} />;
  if (sub === 'practice' && seg[3]) return <PracticePage key={seg[3]} student={student} scope={seg[3]} />;

  return (
    <div className="student-wrap fade-in">
      <Hero student={student} />
      <div className="student-nav">
        <button className={cx(sub === 'home' && 'on')} onClick={() => navigate(`/s/${student.slug}`)}>
          <ClipboardList size={16} /> Bài tập
        </button>
        <button className={cx(sub === 'units' && 'on')} onClick={() => navigate(`/s/${student.slug}/units`)}>
          <Layers size={16} /> Unit
        </button>
        <button className={cx(sub === 'vocab' && 'on')} onClick={() => navigate(`/s/${student.slug}/vocab`)}>
          <BookMarked size={16} /> Kho Từ Vựng
        </button>
      </div>
      {sub === 'home' && <Home student={student} />}
      {sub === 'units' && !seg[3] && <UnitList student={student} />}
      {sub === 'units' && seg[3] && <UnitView student={student} unitId={seg[3]} tab={seg[4] || 'vocab'} />}
      {sub === 'vocab' && (
        <VocabBank words={studentWordPool(db, student)} units={db.units} stats={db.stats[student.id] || {}} student />
      )}
    </div>
  );
}

// ───────────────────────── Hero + Mastery Bar ─────────────────────────
function Hero({ student }: { student: Student }) {
  const db = useDB();
  const pool = studentWordPool(db, student);
  const st = db.stats[student.id] || {};
  const learned = pool.filter((w) => st[w.id] && st[w.id].level !== 'new').length;
  const pct = pool.length ? learned / pool.length : 0;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setShown(pct), 120);
    return () => clearTimeout(t);
  }, [pct]);
  const completed = db.assignments.filter((a) => a.studentId === student.id && a.status === 'completed');
  const perfect = completed.some((a) => a.result && a.result.firstTryCorrect === a.result.totalWords);
  const firstName = student.name.trim().split(/\s+/).slice(-1)[0];
  const streak = liveStreak(student.streakDays, student.lastStudyDate);
  const mine = useSessions().student;
  const className = db.teachers.find((t) => t.id === student.teacherId)?.name ?? (mine && mine.studentId === student.id ? mine.teacherName : '');
  const hour = new Date().getHours();
  const greet = hour < 11 ? 'Chào buổi sáng' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  const badges = [
    { icon: '🌱', label: 'Bài đầu tiên', on: completed.length >= 1, bg: 'var(--sage-soft)' },
    { icon: '📚', label: '25 từ đã học', on: learned >= 25, bg: 'var(--blue-soft)' },
    { icon: '⭐', label: 'Đúng hết lần đầu', on: perfect, bg: 'var(--ochre-soft)' },
    { icon: '🔥', label: '5 bài hoàn thành', on: completed.length >= 5, bg: 'var(--accent-soft)' },
    { icon: '🏆', label: 'Thuộc 50% kho từ', on: pct >= 0.5, bg: 'var(--coral-soft)' },
  ];
  const msg =
    pct === 0 ? 'Hành trình nào cũng bắt đầu từ từ đầu tiên. Cùng bắt đầu nhé!' : pct < 0.3 ? 'Khởi đầu tuyệt vời — mỗi ngày một chút là đủ!' : pct < 0.7 ? 'Bạn đang tiến bộ rất đều. Giữ nhịp này nhé!' : pct < 1 ? 'Sắp chạm đích rồi! Cố lên!' : 'Bạn đã học hết kho từ — xuất sắc!';
  return (
    <div className="hero">
      <div className="small muted">
        {greet}, Lớp {student.grade}
        {className && <> · Lớp của <b>{className}</b></>}
      </div>
      <div className="between mt-8" style={{ alignItems: 'flex-start' }}>
        <h1 className="hero-title">{firstName} ơi, hôm nay mình học gì nào? ✏️</h1>
        {streak > 0 && (
          <span className="streak" style={{ fontSize: 14, padding: '6px 12px' }} title="Số ngày học liên tiếp">
            🔥 {streak} ngày liên tiếp
          </span>
        )}
      </div>
      <div className="mt-24">
        <div className="between mb-8">
          <span style={{ fontWeight: 650 }}>
            Đã học <span className="serif" style={{ fontSize: 22 }}>{learned}</span> / {pool.length} từ
          </span>
          <span className="serif" style={{ fontSize: 22, fontWeight: 600, color: 'var(--accent)' }}>
            {Math.round(pct * 100)}%
          </span>
        </div>
        <div className="mastery-bar" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${Math.max(shown > 0 ? 3 : 0, shown * 100)}%` }} />
        </div>
        <p className="small muted mt-8">{msg}</p>
      </div>
      <div className="badges mt-16">
        {badges.map((b) => (
          <span key={b.label} className={cx('badge-medal', !b.on && 'locked')} title={b.on ? 'Đã đạt' : 'Chưa mở khóa'}>
            <span className="ic" style={{ background: b.bg }}>
              {b.icon}
            </span>
            {b.label}
          </span>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── Home: notifications & tasks ─────────────────────────
function Home({ student }: { student: Student }) {
  const db = useDB();
  const mine = db.assignments.filter((a) => a.studentId === student.id);
  const pending = mine.filter((a) => a.status === 'pending').sort((a, b) => b.createdAt - a.createdAt);
  const doing = mine.filter((a) => a.status === 'in_progress');
  const done = mine.filter((a) => a.status === 'completed').sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));

  useEffect(() => {
    const fresh = pending.filter((a) => !a.seenByStudent);
    if (fresh.length) {
      toast(`📬 Bạn có ${fresh.length} bài tập mới từ giáo viên!`, 'ink', 3500);
      fresh.forEach((a) => markSeen(a.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.map((a) => a.id).join()]);

  const accept = (a: Assignment) => {
    acceptAssignment(a.id);
    navigate(`/s/${student.slug}/task/${a.id}`);
  };

  return (
    <div className="stack-lg">
      {pending.length > 0 && (
        <section className="stack">
          <h2 className="serif" style={{ fontSize: 22, fontWeight: 500 }}>
            <Gift size={20} style={{ verticalAlign: -3, color: 'var(--accent)' }} /> Bài tập mới · Chờ nhận bài
          </h2>
          {pending.map((a) => (
            <div key={a.id} className="card task-card new">
              <div className="between" style={{ flexWrap: 'wrap' }}>
                <div className="grow">
                  <div className="row-wrap">
                    <span className="chip accent">Chờ nhận bài</span>
                    {a.kind === 'weak' && <span className="chip coral">Ôn từ hay sai</span>}
                    <span className="tiny faint">{timeAgo(a.createdAt)}</span>
                  </div>
                  <h3 className="serif mt-8" style={{ fontSize: 21, fontWeight: 500 }}>
                    {a.title}
                  </h3>
                  <div className="small muted mt-8">
                    {a.wordIds.length} từ · {a.modes.map((m) => MODE_META[m].short).join(' → ')} · bắt đầu bằng 60 giây khởi động flashcard
                  </div>
                </div>
                <button className="btn primary lg" onClick={() => accept(a)}>
                  <Check size={18} /> Accept · Nhận bài
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {doing.length > 0 && (
        <section className="stack">
          <h2 className="serif" style={{ fontSize: 22, fontWeight: 500 }}>
            Đang làm dở
          </h2>
          {doing.map((a) => {
            const run = db.runs[a.id];
            const p = run ? progress(run.plan, run.state) : null;
            const inLoop = run && (run.state.phase === 'loop' || run.state.phase === 'interlude');
            const left = run ? (inLoop ? run.state.queue.length : 0) : 0;
            return (
              <div key={a.id} className="card task-card doing hoverable" onClick={() => navigate(`/s/${student.slug}/task/${a.id}`)}>
                <div className="between" style={{ flexWrap: 'wrap' }}>
                  <div className="grow">
                    <span className="chip ochre">
                      <span className="dot live" /> Đang làm bài
                    </span>
                    <h3 className="serif mt-8" style={{ fontSize: 21, fontWeight: 500 }}>
                      {a.title}
                    </h3>
                    <div className="small muted mt-8">
                      {!run
                        ? 'Bấm để tiếp tục'
                        : run.state.phase === 'warmup'
                          ? 'Bạn đang ở bước khởi động flashcard'
                          : inLoop
                            ? `Vòng sửa sai — chỉ còn ${left} lượt nữa thôi!`
                            : `Đã đi được ${Math.round((p?.pct || 0) * 100)}% — tiếp tục ngay đúng câu đang làm dở`}
                    </div>
                    {p && <div className={cx('bar thin mt-8', inLoop && 'sage')} style={{ maxWidth: 360 }}><i style={{ width: `${Math.round(p.pct * 100)}%` }} /></div>}
                  </div>
                  <button className="btn primary">
                    <PlayCircle size={18} /> Tiếp tục
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {pending.length === 0 && doing.length === 0 && (
        <div className="card">
          <Empty icon={<Sparkles size={24} />} title="Bạn đã hoàn thành hết bài tập 🎉">
            Trong lúc chờ bài mới, hãy vào tab <b>Unit</b> để luyện tập tự do hoặc đọc lại ngữ pháp nhé.
          </Empty>
        </div>
      )}

      {done.length > 0 && (
        <section className="stack">
          <h2 className="serif" style={{ fontSize: 22, fontWeight: 500 }}>
            Đã hoàn thành
          </h2>
          {done.slice(0, 6).map((a) => (
            <div key={a.id} className="card tight task-card done hoverable" onClick={() => navigate(`/s/${student.slug}/task/${a.id}`)}>
              <div className="between">
                <div>
                  <b>{a.title}</b>
                  <div className="tiny faint">
                    {a.completedAt ? timeAgo(a.completedAt) : ''} · {a.wordIds.length} từ{a.result ? ` · ${fmtDuration(a.result.activeMs)}` : ''}
                  </div>
                </div>
                <div className="row">
                  {a.result && a.result.firstTryCorrect === a.result.totalWords && <Star size={16} color="var(--ochre)" fill="var(--ochre)" />}
                  <span className="chip sage">
                    <Trophy size={12} /> 100%
                  </span>
                </div>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ───────────────────────── Task (assignment) page ─────────────────────────
function TaskPage({ student, id }: { student: Student; id: string }) {
  const db = useDB();
  const a = db.assignments.find((x) => x.id === id && x.studentId === student.id);
  const [snapshot, setSnapshot] = useState<{ result: AssignmentResult; bestStreak: number } | null>(null);
  const words = useMemo(() => new Map(db.words.map((w) => [w.id, w])), [db.words]);
  const back = useCallback(() => navigate(`/s/${student.slug}`), [student.slug]);

  // in_progress but run missing (e.g. data imported from another device) → rebuild safely
  useEffect(() => {
    if (a && a.status === 'in_progress' && !db.runs[a.id]) rebuildRun(a.id);
  }, [a, db.runs]);

  const onDone = useCallback(
    (plan: RunPlan, state: RunState) => {
      setSnapshot({ result: finalize(plan, state, (wid) => getDB().words.some((w) => w.id === wid)), bestStreak: state.bestStreak });
      completeAssignment(id);
    },
    [id],
  );

  if (snapshot) return <DoneScreen result={snapshot.result} words={words} bestStreak={snapshot.bestStreak} scored onBack={back} />;

  if (!a) {
    return (
      <div className="student-wrap">
        <div className="card">
          <Empty icon={<ClipboardList size={24} />} title="Bài tập không còn tồn tại">
            <button className="btn mt-16" onClick={back}>
              <ArrowLeft size={16} /> Về trang chính
            </button>
          </Empty>
        </div>
      </div>
    );
  }
  if (a.status === 'pending') {
    return (
      <div className="student-wrap">
        <div className="card center">
          <h2 className="serif" style={{ fontSize: 26, fontWeight: 500 }}>
            {a.title}
          </h2>
          <p className="muted mt-8">{a.wordIds.length} từ · bấm nhận bài để bắt đầu khởi động</p>
          <button
            className="btn primary lg mt-24"
            onClick={() => {
              acceptAssignment(a.id);
            }}
          >
            <Check size={18} /> Accept · Nhận bài
          </button>
        </div>
      </div>
    );
  }
  if (a.status === 'completed') {
    if (!a.result) return null;
    return <DoneScreen result={a.result} words={words} scored onBack={back} celebrate={false} />;
  }
  if (!db.runs[a.id]) return null;
  return <RunPlayer runKey={a.id} title={a.title} scored onExit={back} onScoringStart={() => markScoringStarted(a.id)} onDone={onDone} />;
}

// ───────────────────────── Units ─────────────────────────
function UnitList({ student }: { student: Student }) {
  const db = useDB();
  const units = db.units.filter((u) => student.unitIds.includes(u.id)).sort((a, b) => a.grade - b.grade || a.number - b.number);
  const personal = db.words.filter((w) => w.ownerStudentId === student.id);
  const st = db.stats[student.id] || {};
  const card = (key: string, title: string, sub: string, words: Word[], onClick: () => void, label: string) => {
    const learned = words.filter((w) => st[w.id] && st[w.id].level !== 'new').length;
    return (
      <div key={key} className="card hoverable" onClick={onClick}>
        <span className="chip accent">{label}</span>
        <h3 className="serif mt-16" style={{ fontSize: 22, fontWeight: 500 }}>
          {title}
        </h3>
        <p className="small muted mt-8">{sub}</p>
        <div className="bar thin mt-16">
          <i style={{ width: `${words.length ? (learned / words.length) * 100 : 0}%` }} />
        </div>
        <div className="tiny faint mt-8">
          {learned}/{words.length} từ đã học
        </div>
      </div>
    );
  };
  return (
    <div className="grid grid-3">
      {units.map((u) =>
        card(u.id, u.title, u.description || '', db.words.filter((w) => w.unitId === u.id), () => navigate(`/s/${student.slug}/units/${u.id}`), `Lớp ${u.grade} · Unit ${u.number}`),
      )}
      {personal.length > 0 && card('personal', 'Từ riêng của bạn', 'Những từ giáo viên thêm riêng cho bạn', personal, () => navigate(`/s/${student.slug}/units/personal`), 'Từ bổ sung')}
      {units.length === 0 && personal.length === 0 && (
        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <Empty icon={<Layers size={24} />} title="Chưa có Unit nào">
            Giáo viên sẽ sớm gắn Unit cho bạn.
          </Empty>
        </div>
      )}
    </div>
  );
}

function UnitView({ student, unitId, tab }: { student: Student; unitId: string; tab: string }) {
  const db = useDB();
  const isPersonal = unitId === 'personal';
  const unit: Unit | undefined = db.units.find((u) => u.id === unitId);
  const allowed = isPersonal || (unit && student.unitIds.includes(unit.id));
  const words = isPersonal ? db.words.filter((w) => w.ownerStudentId === student.id) : db.words.filter((w) => w.unitId === unitId);
  const st = db.stats[student.id] || {};
  const base = `/s/${student.slug}/units/${unitId}`;
  const html = useMemo(() => renderMarkdown(unit?.grammar || ''), [unit?.grammar]);
  if (!allowed) {
    return (
      <div className="card">
        <Empty icon={<Layers size={24} />} title="Unit này chưa được giao cho bạn" />
      </div>
    );
  }
  const t = ['vocab', 'grammar', 'practice'].includes(tab) ? tab : 'vocab';
  return (
    <div className="fade-in">
      <button className="btn ghost sm mb-16" onClick={() => navigate(`/s/${student.slug}/units`)}>
        <ArrowLeft size={15} /> Tất cả Unit
      </button>
      <div className="eyebrow">{isPersonal ? 'Từ bổ sung' : `Lớp ${unit!.grade} · Unit ${unit!.number}`}</div>
      <h1 className="page-title">{isPersonal ? 'Từ riêng của bạn' : unit!.title}</h1>
      <div className="tabs mt-16">
        <button className={cx('tab', t === 'vocab' && 'on')} onClick={() => navigate(`${base}/vocab`, { replace: true })}>
          <BookOpen size={15} /> Từ mới
        </button>
        {!isPersonal && (
          <button className={cx('tab', t === 'grammar' && 'on')} onClick={() => navigate(`${base}/grammar`, { replace: true })}>
            <GraduationCap size={15} /> Ngữ pháp
          </button>
        )}
        <button className={cx('tab', t === 'practice' && 'on')} onClick={() => navigate(`${base}/practice`, { replace: true })}>
          <Repeat size={15} /> Luyện tập
        </button>
      </div>
      {t === 'vocab' && <VocabBank words={words} units={db.units} stats={st} student showUnit={false} />}
      {t === 'grammar' && !isPersonal && (
        <div className="card">
          {unit!.grammar.trim() ? <div className="prose" dangerouslySetInnerHTML={{ __html: html }} /> : <Empty icon={<GraduationCap size={24} />} title="Giáo viên chưa thêm phần ngữ pháp" />}
        </div>
      )}
      {t === 'practice' && <PracticeSetup student={student} scope={unitId} words={words} />}
    </div>
  );
}

function PracticeSetup({ student, scope, words }: { student: Student; scope: string; words: Word[] }) {
  const db = useDB();
  const key = practiceKey(student.id, scope);
  const existing = db.runs[key];
  const [modes, setModes] = useState<Record<Mode, boolean>>({ match: true, quiz: true, type: true });
  const [count, setCount] = useState<number>(Math.min(10, words.length));
  const [focus, setFocus] = useState<'all' | 'weak'>('all');
  const st = db.stats[student.id] || {};
  const weak = words.filter((w) => st[w.id]?.level === 'learning');
  const sourceWords = focus === 'weak' && weak.length ? weak : words;
  const start = () => {
    const ms = (Object.keys(modes) as Mode[]).filter((m) => modes[m]);
    if (!ms.length) return toast('Hãy chọn ít nhất một dạng bài', 'coral');
    const ids = sourceWords
      .slice()
      .sort(() => Math.random() - 0.5)
      .slice(0, Math.max(1, count))
      .map((w) => w.id);
    startPractice(student.id, scope, ids, ms);
    navigate(`/s/${student.slug}/practice/${scope}`);
  };
  if (!words.length)
    return (
      <div className="card">
        <Empty icon={<Repeat size={24} />} title="Chưa có từ để luyện tập" />
      </div>
    );
  return (
    <div className="card">
      <div className="card-title">
        <Repeat size={18} /> Luyện tập tự do — không giới hạn, không tính điểm
      </div>
      <p className="card-sub">Ôn theo đúng cơ chế học từ mới: khởi động flashcard → các dạng bài → vòng sửa sai đến khi đạt 100%.</p>
      {existing && (
        <div className="callout sage mt-16">
          <span className="small grow">Bạn có một phiên luyện tập đang làm dở.</span>
          <button className="btn sage sm" onClick={() => navigate(`/s/${student.slug}/practice/${scope}`)}>
            Tiếp tục <ArrowRight size={14} />
          </button>
        </div>
      )}
      <div className="grid grid-2 mt-24">
        <div>
          <div className="label">Dạng bài</div>
          <div className="stack" style={{ gap: 10 }}>
            {(['match', 'quiz', 'type'] as Mode[]).map((m) => (
              <div key={m} className="between">
                <span>
                  <b>{MODE_META[m].label}</b>
                  <div className="tiny faint">{MODE_META[m].desc}</div>
                </span>
                <Switch on={modes[m]} onChange={(v) => setModes((x) => ({ ...x, [m]: v }))} label={MODE_META[m].label} />
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="label">Số lượng từ</div>
          <div className="seg">
            {[5, 10, 20].filter((n) => n < sourceWords.length).map((n) => (
              <button key={n} className={cx(count === n && 'on')} onClick={() => setCount(n)}>
                {n} từ
              </button>
            ))}
            <button className={cx(count >= sourceWords.length && 'on')} onClick={() => setCount(sourceWords.length)}>
              Tất cả ({sourceWords.length})
            </button>
          </div>
          {weak.length > 0 && (
            <>
              <div className="label mt-16">Tập trung vào</div>
              <div className="seg">
                <button className={cx(focus === 'all' && 'on')} onClick={() => setFocus('all')}>
                  Mọi từ
                </button>
                <button className={cx(focus === 'weak' && 'on')} onClick={() => setFocus('weak')}>
                  Từ đang ôn ({weak.length})
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="mt-24">
        <button className="btn primary lg" onClick={start}>
          <PlayCircle size={18} /> {existing ? 'Bắt đầu phiên mới' : 'Bắt đầu luyện tập'}
        </button>
      </div>
    </div>
  );
}

function PracticePage({ student, scope }: { student: Student; scope: string }) {
  const db = useDB();
  const key = practiceKey(student.id, scope);
  const run = db.runs[key];
  const [snap, setSnap] = useState<{ result: AssignmentResult; bestStreak: number; ids: string[]; modes: Mode[] } | null>(null);
  const words = useMemo(() => new Map(db.words.map((w) => [w.id, w])), [db.words]);
  const unitPath = `/s/${student.slug}/units/${scope}/practice`;
  const onDone = useCallback(
    (plan: RunPlan, state: RunState) => {
      setSnap({ result: finalize(plan, state, (wid) => getDB().words.some((w) => w.id === wid)), bestStreak: state.bestStreak, ids: plan.wordIds, modes: plan.modes });
      endPractice(key);
    },
    [key],
  );
  if (snap)
    return (
      <DoneScreen
        result={snap.result}
        words={words}
        bestStreak={snap.bestStreak}
        scored={false}
        onBack={() => navigate(unitPath)}
        onAgain={() => {
          startPractice(student.id, scope, snap.ids, snap.modes);
          setSnap(null);
        }}
      />
    );
  if (!run) {
    return (
      <div className="student-wrap">
        <div className="card">
          <Empty icon={<Repeat size={24} />} title="Không có phiên luyện tập nào đang mở">
            <button className="btn mt-16" onClick={() => navigate(unitPath)}>
              Thiết lập phiên mới
            </button>
          </Empty>
        </div>
      </div>
    );
  }
  const unit = getDB().units.find((u) => u.id === scope);
  return <RunPlayer runKey={key} title={`Luyện tập · ${unit ? unit.title : 'Từ riêng'}`} scored={false} onExit={() => navigate(unitPath)} onDone={onDone} />;
}
