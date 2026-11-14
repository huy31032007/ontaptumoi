import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  Library,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Target,
  Trash2,
  Zap,
  ClipboardList,
} from 'lucide-react';
import type { Assignment, Student } from '../lib/types';
import { MODE_META } from '../lib/types';
import { studentWordPool, unitLabel, useDB, weakWords } from '../lib/store';
import { createAssignment, deleteAssignment, deleteStudent, deleteWord, updateStudent } from '../lib/actions';
import { navigate, studentLink } from '../lib/router';
import { Avatar, Empty, LevelChip, Modal, confirmDialog, copyText, toast } from '../components/ui';
import { VocabBank } from '../components/VocabBank';
import { WordEditor } from '../components/WordEditor';
import { AssignWizard } from './AssignWizard';
import { ImportWords } from './ImportWords';
import { cx, fmtDateTime, fmtDuration, timeAgo } from '../lib/utils';
import type { Word } from '../lib/types';

export function StatusChip({ a }: { a: Assignment }) {
  if (a.status === 'pending') return <span className="chip accent">Chờ nhận bài</span>;
  if (a.status === 'in_progress')
    return (
      <span className="chip ochre">
        <span className="dot live" /> Đang làm bài
      </span>
    );
  return (
    <span className="chip sage">
      <Check size={12} /> Hoàn thành 100%
    </span>
  );
}

export function StudentProfile({ id, tab }: { id: string; tab: string }) {
  const db = useDB();
  const student = db.students.find((s) => s.id === id);
  const [assigning, setAssigning] = useState(false);
  const [editing, setEditing] = useState(false);
  if (!student) {
    return (
      <div className="card">
        <Empty icon={<Library size={24} />} title="Không tìm thấy học sinh">
          <button className="btn mt-16" onClick={() => navigate('/teacher/students')}>
            Về danh sách
          </button>
        </Empty>
      </div>
    );
  }
  const t = ['overview', 'assignments', 'materials', 'mastery'].includes(tab) ? tab : 'overview';
  const go = (x: string) => navigate(`/teacher/students/${student.id}?tab=${x}`, { replace: true });
  const link = studentLink(student.slug);
  const assignments = db.assignments.filter((a) => a.studentId === student.id).sort((a, b) => b.createdAt - a.createdAt);
  const pool = studentWordPool(db, student);
  const stats = db.stats[student.id] || {};
  const levels = { new: 0, learning: 0, mastered: 0 };
  pool.forEach((w) => levels[stats[w.id]?.level || 'new']++);
  const live = assignments.find((a) => a.status === 'in_progress');

  return (
    <div className="fade-in">
      <button className="btn ghost sm mb-16" onClick={() => navigate('/teacher/students')}>
        <ArrowLeft size={15} /> Học sinh
      </button>
      <div className="card mb-24">
        <div className="between" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div className="row" style={{ gap: 16 }}>
            <Avatar name={student.name} color={student.color} size="lg" />
            <div>
              <h1 className="page-title" style={{ fontSize: 28 }}>
                {student.name}
              </h1>
              <div className="row-wrap mt-8">
                <span className="chip ink">Lớp {student.grade}</span>
                <span className="chip">{pool.length} từ trong kho</span>
                {live && (
                  <span className="chip ochre">
                    <span className="dot live" /> Đang làm “{live.title}”
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="row-wrap">
            <button className="btn" onClick={() => setEditing(true)}>
              <Pencil size={15} /> Sửa hồ sơ
            </button>
            <button className="btn primary" onClick={() => setAssigning(true)}>
              <Send size={16} /> Giao bài tập
            </button>
          </div>
        </div>
        <div className="divider" />
        <div className="row-wrap">
          <span className="small muted">Link truy cập cố định:</span>
          <code className="small" style={{ background: 'var(--margin)', padding: '6px 10px', borderRadius: 8, wordBreak: 'break-all' }}>
            {link}
          </code>
          <button
            className="btn sm"
            onClick={async () => {
              const ok = await copyText(link);
              toast(ok ? 'Đã copy link — gửi cho học sinh nhé!' : 'Không copy được, hãy bôi đen và copy thủ công', ok ? 'sage' : 'coral');
            }}
          >
            <Copy size={14} /> Copy Link
          </button>
          <button className="btn sm ghost" onClick={() => navigate(`/s/${student.slug}`)}>
            <ExternalLink size={14} /> Mở như học sinh
          </button>
        </div>
      </div>

      <WeakWordsCard student={student} />

      <div className="tabs mt-24">
        <button className={cx('tab', t === 'overview' && 'on')} onClick={() => go('overview')}>
          Tổng quan
        </button>
        <button className={cx('tab', t === 'assignments' && 'on')} onClick={() => go('assignments')}>
          Bài tập & Analytics <span className="chip">{assignments.length}</span>
        </button>
        <button className={cx('tab', t === 'materials' && 'on')} onClick={() => go('materials')}>
          Học liệu
        </button>
        <button className={cx('tab', t === 'mastery' && 'on')} onClick={() => go('mastery')}>
          Mức độ từ vựng
        </button>
      </div>

      {t === 'overview' && (
        <div className="stack-lg">
          <div className="grid grid-4">
            <div className="card stat">
              <div className="stat-value">{pool.length}</div>
              <div className="stat-label">Tổng số từ</div>
            </div>
            <div className="card stat">
              <div className="stat-value" style={{ color: 'var(--sage)' }}>
                {levels.mastered}
              </div>
              <div className="stat-label">Đã thuộc (100%)</div>
            </div>
            <div className="card stat">
              <div className="stat-value" style={{ color: 'var(--ochre)' }}>
                {levels.learning}
              </div>
              <div className="stat-label">Đang học · hay sai (50%)</div>
            </div>
            <div className="card stat">
              <div className="stat-value" style={{ color: 'var(--ink-3)' }}>
                {levels.new}
              </div>
              <div className="stat-label">Chưa học (0%)</div>
            </div>
          </div>
          <div className="card">
            <div className="card-title">
              <BarChart3 size={18} /> Phân bố 3 mức độ
            </div>
            <div className="stack-bar mt-16" style={{ height: 14 }}>
              <i style={{ width: `${(levels.mastered / Math.max(1, pool.length)) * 100}%`, background: 'var(--sage)' }} />
              <i style={{ width: `${(levels.learning / Math.max(1, pool.length)) * 100}%`, background: 'var(--ochre)' }} />
              <i style={{ width: `${(levels.new / Math.max(1, pool.length)) * 100}%`, background: 'var(--line-strong)' }} />
            </div>
            <div className="row-wrap mt-16">
              <LevelChip level="mastered" /> <LevelChip level="learning" /> <LevelChip level="new" />
            </div>
          </div>
          <div className="card">
            <div className="between mb-16">
              <div className="card-title">
                <ClipboardList size={18} /> Bài tập gần đây
              </div>
              <button className="btn sm ghost" onClick={() => go('assignments')}>
                Xem tất cả
              </button>
            </div>
            <AssignmentList items={assignments.slice(0, 4)} />
          </div>
        </div>
      )}

      {t === 'assignments' && (
        <div className="stack">
          <div className="row-wrap">
            <button className="btn primary" onClick={() => setAssigning(true)}>
              <Send size={16} /> Giao bài tập mới
            </button>
          </div>
          <AssignmentList items={assignments} expandable />
        </div>
      )}

      {t === 'materials' && <Materials student={student} />}

      {t === 'mastery' && (
        <div className="stack">
          <p className="small muted">
            <b>Chưa học (0%)</b>: chưa qua bài tập · <b>Đang học (50%)</b>: đã làm nhưng phải sửa sai ≥ 1 lần · <b>Đã thuộc (100%)</b>: đúng ngay lần đầu ở mọi dạng trong bài gần nhất.
          </p>
          <VocabBank words={pool} units={db.units} stats={stats} />
        </div>
      )}

      {assigning && <AssignWizard student={student} onClose={() => setAssigning(false)} />}
      {editing && <EditStudent student={student} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** 1-Click Weak Words Assignment */
function WeakWordsCard({ student }: { student: Student }) {
  const db = useDB();
  const weak = weakWords(db, student);
  const stats = db.stats[student.id] || {};
  const weakSet = new Set(weak.map((w) => w.id));
  const pendingSame = db.assignments.find(
    (a) => a.studentId === student.id && a.status !== 'completed' && a.kind === 'weak' && a.wordIds.length === weak.length && a.wordIds.every((id) => weakSet.has(id)),
  );
  if (weak.length === 0) {
    return (
      <div className="callout sage">
        <span className="ic" style={{ background: '#fff' }}>
          <Check size={22} color="var(--sage)" />
        </span>
        <div className="grow">
          <b>Không có từ hay sai</b>
          <div className="small muted">Học sinh này chưa có từ nào cần ôn lại. Tuyệt vời!</div>
        </div>
      </div>
    );
  }
  const assign = () => {
    createAssignment({
      studentId: student.id,
      title: `Ôn lại ${weak.length} từ hay sai`,
      kind: 'weak',
      sourceLabel: 'Từ hay sai',
      wordIds: weak.map((w) => w.id),
      modes: ['match', 'quiz', 'type'],
    });
    toast(`Đã giao ôn lại ${weak.length} từ cho ${student.name} 🎯`, 'sage', 3200);
  };
  return (
    <div className="callout coral">
      <span className="ic" style={{ background: '#fff' }}>
        <Zap size={22} color="var(--coral)" />
      </span>
      <div className="grow" style={{ minWidth: 220 }}>
        <div>
          Học sinh này đang có <b style={{ color: 'var(--coral)', fontSize: 18 }}>{weak.length} từ hay sai</b> qua các bài trước
        </div>
        <div className="row-wrap mt-8">
          {weak.slice(0, 10).map((w) => (
            <span key={w.id} className="chip coral">
              {w.word} · sai {stats[w.id]?.wrongTotal || 0}
            </span>
          ))}
          {weak.length > 10 && <span className="chip">+{weak.length - 10}</span>}
        </div>
      </div>
      {pendingSame ? (
        <span className="chip ochre">Đã giao — {pendingSame.status === 'pending' ? 'chờ nhận bài' : 'đang làm'}</span>
      ) : (
        <button className="btn dark" onClick={assign}>
          <Zap size={16} /> Giao ôn lại {weak.length} từ này ngay
        </button>
      )}
    </div>
  );
}

export function AssignmentList({ items, expandable }: { items: Assignment[]; expandable?: boolean }) {
  const db = useDB();
  const [open, setOpen] = useState<string | null>(null);
  const words = useMemo(() => new Map(db.words.map((w) => [w.id, w])), [db.words]);
  if (!items.length)
    return (
      <Empty icon={<ClipboardList size={22} />} title="Chưa có bài tập nào">
        Bấm “Giao bài tập” để bắt đầu.
      </Empty>
    );
  return (
    <div className="stack">
      {items.map((a) => {
        const isOpen = open === a.id;
        const r = a.result;
        const run = db.runs[a.id];
        const wrong = r ? Object.entries(r.wrongCounts).sort((x, y) => y[1] - x[1]) : [];
        return (
          <div key={a.id} className={cx('card tight', 'task-card', a.status === 'in_progress' && 'doing', a.status === 'completed' && 'done')}>
            <div className="between" style={{ flexWrap: 'wrap' }}>
              <div className="grow">
                <div className="row-wrap">
                  <b>{a.title}</b>
                  <StatusChip a={a} />
                  {a.kind === 'weak' && <span className="chip coral">Từ hay sai</span>}
                </div>
                <div className="tiny faint mt-8">
                  {a.sourceLabel} · {a.wordIds.length} từ · {a.modes.map((m) => MODE_META[m].short).join(' → ')} · giao {timeAgo(a.createdAt)}
                </div>
              </div>
              {r && (
                <div className="row-wrap">
                  <span className="chip sage">
                    <Target size={12} /> {r.firstTryCorrect}/{r.totalWords} đúng ngay
                  </span>
                  <span className="chip ochre">
                    <RotateCcw size={12} /> {r.retryCount} vòng lặp
                  </span>
                </div>
              )}
              {a.status === 'in_progress' && run && (
                <span className="tiny faint">
                  {run.state.phase === 'warmup' ? 'Đang khởi động flashcard' : run.state.phase === 'loop' || run.state.phase === 'interlude' ? `Vòng sửa sai · còn ${run.state.queue.length} lượt` : 'Đang làm lượt chính'}
                </span>
              )}
              <div className="row">
                {expandable && (
                  <button className="btn sm ghost" onClick={() => setOpen(isOpen ? null : a.id)}>
                    {r ? 'Analytics' : 'Chi tiết'} {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                )}
                {expandable && (
                  <button
                    className="btn ghost icon sm danger"
                    aria-label="Xóa bài tập"
                    onClick={async () => {
                      if (await confirmDialog('Xóa bài tập này?', a.status === 'completed' ? 'Kết quả analytics của bài sẽ bị xóa (mức độ thuộc từ vẫn giữ nguyên).' : 'Học sinh sẽ không còn thấy bài tập này.', 'Xóa')) {
                        deleteAssignment(a.id);
                        toast('Đã xóa bài tập');
                      }
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
            {isOpen && (
              <div className="mt-16">
                <div className="grid grid-4">
                  <div className="card tight flat">
                    <CalendarClock size={16} color="var(--ink-3)" />
                    <div className="tiny faint mt-8">Nhận bài</div>
                    <div className="small" style={{ fontWeight: 650 }}>
                      {fmtDateTime(a.acceptedAt)}
                    </div>
                  </div>
                  <div className="card tight flat">
                    <Flame size={16} color="var(--accent)" />
                    <div className="tiny faint mt-8">Bắt đầu tính điểm</div>
                    <div className="small" style={{ fontWeight: 650 }}>
                      {fmtDateTime(a.startedAt)}
                    </div>
                  </div>
                  <div className="card tight flat">
                    <Check size={16} color="var(--sage)" />
                    <div className="tiny faint mt-8">Hoàn thành</div>
                    <div className="small" style={{ fontWeight: 650 }}>
                      {fmtDateTime(a.completedAt)}
                    </div>
                  </div>
                  <div className="card tight flat">
                    <Clock size={16} color="var(--blue)" />
                    <div className="tiny faint mt-8">Thời gian làm bài</div>
                    <div className="small" style={{ fontWeight: 650 }}>
                      {r ? `${fmtDuration(r.activeMs)} tập trung` : '—'}
                    </div>
                    {a.startedAt && a.completedAt && <div className="tiny faint">tổng {fmtDuration(a.completedAt - a.startedAt)}</div>}
                  </div>
                </div>
                {r && (
                  <div className="mt-16">
                    <div className="small" style={{ fontWeight: 650 }}>
                      Retry count: {r.retryCount} vòng lặp sửa sai · Các từ sai:
                    </div>
                    {wrong.length === 0 ? (
                      <div className="small muted mt-8">Không sai từ nào — đúng 100% ngay lần đầu! 🌟</div>
                    ) : (
                      <div className="table-wrap mt-8">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Từ</th>
                              <th>Nghĩa</th>
                              <th>Số lần sai</th>
                            </tr>
                          </thead>
                          <tbody>
                            {wrong.map(([id, n]) => (
                              <tr key={id}>
                                <td className="word-cell" style={{ fontSize: 15 }}>
                                  {words.get(id)?.word || '(đã xóa)'}
                                </td>
                                <td className="small">{words.get(id)?.meaning}</td>
                                <td>
                                  <span className={cx('chip', n >= 3 ? 'coral' : 'ochre')}>sai {n} lần</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
                {!r && (
                  <div className="row-wrap mt-16">
                    {a.wordIds.map((id) => (
                      <span key={id} className="chip">
                        {words.get(id)?.word || '(đã xóa)'}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Materials({ student }: { student: Student }) {
  const db = useDB();
  const [grade, setGrade] = useState(student.grade);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Word | null>(null);
  const grades = Array.from(new Set(db.units.map((u) => u.grade))).sort((a, b) => a - b);
  const units = db.units.filter((u) => u.grade === grade).sort((a, b) => a.number - b.number);
  const otherAttached = db.units.filter((u) => u.grade !== grade && student.unitIds.includes(u.id));
  const personal = db.words.filter((w) => w.ownerStudentId === student.id);
  const toggle = (uid: string, on: boolean) =>
    updateStudent(student.id, { unitIds: on ? [...student.unitIds, uid] : student.unitIds.filter((x) => x !== uid) });

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <div className="card-title">
          <Library size={18} /> Gắn Unit từ Kho Chung
        </div>
        <div className="card-sub">Chọn Lớp → hệ thống lọc các Unit thuộc lớp đó → tích chọn để gắn vào hồ sơ.</div>
        <div className="seg mt-16">
          {grades.map((g) => (
            <button key={g} className={cx(g === grade && 'on')} onClick={() => setGrade(g)}>
              Lớp {g}
              {g === student.grade && ' ★'}
            </button>
          ))}
        </div>
        <div className="stack mt-16" style={{ gap: 8 }}>
          {units.length === 0 && <p className="small faint">Lớp {grade} chưa có Unit nào trong Kho Chung.</p>}
          {units.map((u) => {
            const on = student.unitIds.includes(u.id);
            return (
              <label key={u.id} className={cx('choice-card', on && 'on')}>
                <input type="checkbox" checked={on} onChange={(e) => toggle(u.id, e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
                <span className="grow">
                  <b>
                    Unit {u.number}: {u.title}
                  </b>
                  <div className="tiny muted">{db.words.filter((w) => w.unitId === u.id).length} từ</div>
                </span>
              </label>
            );
          })}
        </div>
        {otherAttached.length > 0 && (
          <>
            <div className="divider" />
            <div className="tiny faint mb-8">Đang gắn từ lớp khác:</div>
            <div className="row-wrap">
              {otherAttached.map((u) => (
                <span key={u.id} className="chip">
                  {unitLabel(u)}
                  <button className="btn ghost icon sm" style={{ width: 20, height: 20 }} onClick={() => toggle(u.id, false)} aria-label="Gỡ">
                    ×
                  </button>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="card">
        <div className="between">
          <div>
            <div className="card-title">
              <Plus size={18} /> Từ vựng riêng của {student.name.split(' ').slice(-1)[0]}
            </div>
            <div className="card-sub">Thêm từ lẻ trực tiếp vào hồ sơ — chỉ học sinh này thấy.</div>
          </div>
          <button className="btn sm primary" onClick={() => setImporting(true)}>
            <Plus size={14} /> Thêm
          </button>
        </div>
        <div className="stack mt-16" style={{ gap: 6 }}>
          {personal.length === 0 && <p className="small faint">Chưa có từ riêng.</p>}
          {personal.map((w) => (
            <div key={w.id} className="between" style={{ padding: '6px 0', borderBottom: '1px solid #f1eadf' }}>
              <div>
                <b className="serif" style={{ fontSize: 16 }}>
                  {w.word}
                </b>{' '}
                <span className="pos">{w.pos}</span>
                <div className="tiny muted">{w.meaning}</div>
              </div>
              <div className="row">
                <button className="btn ghost icon sm" onClick={() => setEditing(w)} aria-label="Sửa">
                  <Pencil size={14} />
                </button>
                <button
                  className="btn ghost icon sm danger"
                  aria-label="Xóa"
                  onClick={async () => {
                    if (await confirmDialog(`Xóa “${w.word}”?`, 'Từ riêng này sẽ bị xóa khỏi hồ sơ học sinh.', 'Xóa')) deleteWord(w.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {importing && <ImportWords unitId={null} ownerStudentId={student.id} topic="Từ bổ sung" title={`Thêm từ riêng cho ${student.name}`} onClose={() => setImporting(false)} />}
      {editing && <WordEditor word={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EditStudent({ student, onClose }: { student: Student; onClose: () => void }) {
  const [name, setName] = useState(student.name);
  const [grade, setGrade] = useState(student.grade);
  const [slug, setSlug] = useState(student.slug);
  return (
    <Modal
      title="Sửa hồ sơ học sinh"
      onClose={onClose}
      footer={
        <>
          <button
            className="btn danger"
            style={{ marginRight: 'auto' }}
            onClick={async () => {
              if (await confirmDialog(`Xóa hồ sơ ${student.name}?`, 'Toàn bộ bài tập, tiến độ và từ riêng của học sinh này sẽ bị xóa vĩnh viễn.', 'Xóa hồ sơ')) {
                deleteStudent(student.id);
                toast('Đã xóa hồ sơ');
                navigate('/teacher/students');
              }
            }}
          >
            <Trash2 size={15} /> Xóa hồ sơ
          </button>
          <button className="btn" onClick={onClose}>
            Hủy
          </button>
          <button
            className="btn primary"
            onClick={() => {
              if (!name.trim()) return toast('Tên không được để trống', 'coral');
              updateStudent(student.id, { name: name.trim(), grade, slug: slug.trim() || name });
              toast('Đã lưu hồ sơ', 'sage');
              onClose();
            }}
          >
            Lưu
          </button>
        </>
      }
    >
      <div className="grid grid-2">
        <div className="field">
          <label className="label">Tên học sinh</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="label">Khối / Lớp</label>
          <select className="select" value={grade} onChange={(e) => setGrade(Number(e.target.value))}>
            {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => (
              <option key={g} value={g}>
                Lớp {g}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field mt-16">
        <label className="label">Đường dẫn riêng</label>
        <div className="row">
          <span className="small faint nowrap">{window.location.origin}/s/</span>
          <input className="input" value={slug} onChange={(e) => setSlug(e.target.value)} />
        </div>
        <div className="hint">Đổi đường dẫn sẽ làm link cũ không còn hoạt động.</div>
      </div>
    </Modal>
  );
}
