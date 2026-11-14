import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Eye, FileUp, Layers, PenSquare, Plus, Repeat, Save, Trash2, Users, Library } from 'lucide-react';
import type { Unit, Word } from '../lib/types';
import { useDB } from '../lib/store';
import { addUnit, deleteUnit, deleteWord, updateStudent, updateUnit } from '../lib/actions';
import { navigate } from '../lib/router';
import { getTeacherSession } from '../lib/accounts';
import { htmlToMarkdown, readDocx } from '../lib/ai';
import { renderMarkdown } from '../lib/markdown';
import { Avatar, Empty, Modal, confirmDialog, toast } from '../components/ui';
import { VocabBank } from '../components/VocabBank';
import { WordEditor } from '../components/WordEditor';
import { ImportWords } from './ImportWords';
import { cx } from '../lib/utils';

const BASE_GRADES = [6, 7, 8, 9];

export function MasterBank({ grade: gradeParam }: { grade?: number }) {
  const db = useDB();
  const grades = useMemo(() => Array.from(new Set([...BASE_GRADES, ...db.units.map((u) => u.grade)])).sort((a, b) => a - b), [db.units]);
  const grade = gradeParam && grades.includes(gradeParam) ? gradeParam : 8;
  const [creating, setCreating] = useState(false);
  const units = db.units.filter((u) => u.grade === grade).sort((a, b) => a.number - b.number);

  return (
    <div className="fade-in">
      <div className="page-head">
        <div>
          <div className="eyebrow">Master Bank</div>
          <h1 className="page-title">Kho Học Liệu Chung</h1>
          <p className="page-sub">Khối/Lớp → Unit → Từ mới · Ngữ pháp · Luyện tập. Tải lên một lần, gắn cho nhiều học sinh.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>
          <Plus size={16} /> Tạo Unit mới
        </button>
      </div>
      <div className="tabs">
        {grades.map((g) => (
          <button key={g} className={cx('tab', g === grade && 'on')} onClick={() => navigate(`/teacher/bank?grade=${g}`)}>
            Lớp {g}
            <span className="chip">{db.units.filter((u) => u.grade === g).length}</span>
          </button>
        ))}
      </div>
      {units.length === 0 ? (
        <div className="card">
          <Empty icon={<Layers size={24} />} title={`Lớp ${grade} chưa có Unit nào`}>
            <button className="btn primary mt-16" onClick={() => setCreating(true)}>
              <Plus size={16} /> Tạo Unit đầu tiên
            </button>
          </Empty>
        </div>
      ) : (
        <div className="grid grid-3">
          {units.map((u) => {
            const n = db.words.filter((w) => w.unitId === u.id).length;
            const users = db.students.filter((s) => s.unitIds.includes(u.id));
            return (
              <div key={u.id} className="card hoverable" onClick={() => navigate(`/teacher/unit/${u.id}`)}>
                <div className="between">
                  <span className="chip accent">Unit {u.number}</span>
                  <span className="tiny faint">{n} từ</span>
                </div>
                <h3 className="serif mt-16" style={{ fontSize: 22, fontWeight: 500 }}>
                  {u.title}
                </h3>
                <p className="small muted mt-8" style={{ minHeight: 40 }}>
                  {u.description || 'Chưa có mô tả.'}
                </p>
                <div className="between mt-16">
                  <div className="row" style={{ gap: 0 }}>
                    {users.slice(0, 4).map((s) => (
                      <span key={s.id} style={{ marginRight: -6 }}>
                        <Avatar name={s.name} color={s.color} />
                      </span>
                    ))}
                    {users.length === 0 && <span className="tiny faint">Chưa gắn cho học sinh</span>}
                  </div>
                  <div className="row tiny faint">
                    <BookOpen size={13} /> {u.grammar.trim() ? 'Có ngữ pháp' : 'Chưa có ngữ pháp'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {creating && <UnitForm grade={grade} onClose={() => setCreating(false)} />}
    </div>
  );
}

function UnitForm({ grade, unit, onClose }: { grade: number; unit?: Unit; onClose: () => void }) {
  const db = useDB();
  const nextNum = Math.max(0, ...db.units.filter((u) => u.grade === grade).map((u) => u.number)) + 1;
  const [g, setG] = useState(unit?.grade ?? grade);
  const [num, setNum] = useState(unit?.number ?? nextNum);
  const [title, setTitle] = useState(unit?.title ?? '');
  const [desc, setDesc] = useState(unit?.description ?? '');
  const save = () => {
    if (!title.trim()) {
      toast('Hãy đặt tên cho Unit', 'coral');
      return;
    }
    const clash = db.units.find((u) => u.grade === g && u.number === num && u.id !== unit?.id);
    if (clash) {
      toast(`Lớp ${g} đã có Unit ${num}: ${clash.title}`, 'coral');
      return;
    }
    if (unit) {
      updateUnit(unit.id, { grade: g, number: num, title: title.trim(), description: desc.trim() });
      toast('Đã cập nhật Unit', 'sage');
    } else {
      const id = addUnit({ grade: g, number: num, title: title.trim(), description: desc.trim(), teacherId: getTeacherSession()?.teacher.id ?? null });
      toast(`Đã tạo Lớp ${g} · Unit ${num}`, 'sage');
      navigate(`/teacher/unit/${id}`);
    }
    onClose();
  };
  return (
    <Modal
      title={unit ? 'Sửa thông tin Unit' : 'Tạo Unit mới'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Hủy
          </button>
          <button className="btn primary" onClick={save}>
            {unit ? 'Lưu' : 'Tạo Unit'}
          </button>
        </>
      }
    >
      <div className="grid grid-2">
        <div className="field">
          <label className="label">Khối / Lớp</label>
          <select className="select" value={g} onChange={(e) => setG(Number(e.target.value))}>
            {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((x) => (
              <option key={x} value={x}>
                Lớp {x}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label">Số thứ tự Unit</label>
          <input className="input" type="number" min={1} value={num} onChange={(e) => setNum(Math.max(1, Number(e.target.value) || 1))} />
        </div>
      </div>
      <div className="field mt-16">
        <label className="label">Tên Unit</label>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Leisure Time" autoFocus />
      </div>
      <div className="field mt-16">
        <label className="label">Mô tả ngắn</label>
        <input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Các hoạt động giải trí…" />
      </div>
    </Modal>
  );
}

export function UnitPage({ unitId, tab }: { unitId: string; tab: string }) {
  const db = useDB();
  const unit = db.units.find((u) => u.id === unitId);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Word | null>(null);
  const [editUnit, setEditUnit] = useState(false);
  if (!unit) {
    return (
      <div className="card">
        <Empty icon={<Library size={24} />} title="Không tìm thấy Unit">
          <button className="btn mt-16" onClick={() => navigate('/teacher/bank')}>
            Về Kho Học Liệu
          </button>
        </Empty>
      </div>
    );
  }
  const words = db.words.filter((w) => w.unitId === unit.id);
  // shared sample library (no owner) is used by every class → read-only; teachers edit only their own units
  const shared = !unit.teacherId;
  const go = (t: string) => navigate(`/teacher/unit/${unit.id}?tab=${t}`, { replace: true });
  const t = ['vocab', 'grammar', 'practice'].includes(tab) ? tab : 'vocab';
  return (
    <div className="fade-in">
      <button className="btn ghost sm mb-16" onClick={() => navigate(`/teacher/bank?grade=${unit.grade}`)}>
        <ArrowLeft size={15} /> Lớp {unit.grade}
      </button>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            Lớp {unit.grade} · Unit {unit.number}
          </div>
          <h1 className="page-title">{unit.title}</h1>
          <p className="page-sub">{unit.description}</p>
        </div>
        {shared ? (
          <span className="chip blue" title="Unit trong kho mẫu dùng chung cho mọi giáo viên — chỉ xem, không sửa/xóa">
            Kho mẫu dùng chung · chỉ xem
          </span>
        ) : (
        <div className="row-wrap">
          <button className="btn" onClick={() => setEditUnit(true)}>
            <PenSquare size={16} /> Sửa
          </button>
          <button
            className="btn danger"
            onClick={async () => {
              if (await confirmDialog('Xóa Unit này?', `Toàn bộ ${words.length} từ, phần ngữ pháp và các liên kết với học sinh của "${unit.title}" sẽ bị xóa. Kết quả các bài đã hoàn thành vẫn được giữ lại.`, 'Xóa Unit')) {
                deleteUnit(unit.id);
                toast('Đã xóa Unit');
                navigate(`/teacher/bank?grade=${unit.grade}`);
              }
            }}
          >
            <Trash2 size={16} />
          </button>
        </div>
        )}
      </div>
      <div className="tabs">
        <button className={cx('tab', t === 'vocab' && 'on')} onClick={() => go('vocab')}>
          1 · Từ mới <span className="chip">{words.length}</span>
        </button>
        <button className={cx('tab', t === 'grammar' && 'on')} onClick={() => go('grammar')}>
          2 · Ngữ pháp
        </button>
        <button className={cx('tab', t === 'practice' && 'on')} onClick={() => go('practice')}>
          3 · Luyện tập
        </button>
      </div>
      {t === 'vocab' && (
        <div className="stack">
          {shared ? (
            <p className="small muted">
              Đây là Unit trong kho mẫu dùng chung cho mọi giáo viên nên chỉ xem được. Muốn soạn từ vựng riêng, hãy bấm “Tạo Unit mới” trong Kho Học Liệu; hoặc thêm từ riêng
              trực tiếp vào hồ sơ từng học sinh.
            </p>
          ) : (
            <div className="row-wrap">
              <button className="btn primary" onClick={() => setImporting(true)}>
                <Plus size={16} /> Thêm từ mới (gõ tay / .docx / dán)
              </button>
            </div>
          )}
          {words.length === 0 ? (
            <div className="card">
              <Empty icon={<BookOpen size={24} />} title="Unit này chưa có từ nào">
                Bấm “Thêm từ mới” để nhập tay hoặc tải lên file .docx.
              </Empty>
            </div>
          ) : (
            <VocabBank
              words={words}
              units={db.units}
              showUnit={false}
              onEdit={shared ? undefined : setEditing}
              onDelete={
                shared
                  ? undefined
                  : async (w) => {
                      if (await confirmDialog(`Xóa từ “${w.word}”?`, 'Từ này sẽ bị gỡ khỏi Unit và các bài tập chưa hoàn thành.', 'Xóa từ')) {
                        deleteWord(w.id);
                        toast('Đã xóa từ');
                      }
                    }
              }
            />
          )}
        </div>
      )}
      {t === 'grammar' &&
        (shared ? (
          <div className="card">
            {unit.grammar.trim() ? <div className="prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(unit.grammar) }} /> : <Empty icon={<BookOpen size={22} />} title="Chưa có nội dung ngữ pháp" />}
          </div>
        ) : (
          <GrammarEditor unit={unit} />
        ))}
      {t === 'practice' && <PracticeInfo unit={unit} wordCount={words.length} />}
      {importing && (
        <ImportWords unitId={unit.id} ownerStudentId={null} topic={words[0]?.topic || unit.title} title={`Thêm từ mới · Unit ${unit.number}: ${unit.title}`} onClose={() => setImporting(false)} />
      )}
      {editing && <WordEditor word={editing} onClose={() => setEditing(null)} />}
      {editUnit && <UnitForm grade={unit.grade} unit={unit} onClose={() => setEditUnit(false)} />}
    </div>
  );
}

function GrammarEditor({ unit }: { unit: Unit }) {
  const [md, setMd] = useState(unit.grammar);
  const [view, setView] = useState<'split' | 'edit' | 'preview'>('split');
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = md !== unit.grammar;
  const html = useMemo(() => renderMarkdown(md), [md]);
  const onFile = async (f?: File | null) => {
    if (!f) return;
    try {
      const c = await readDocx(f);
      const converted = htmlToMarkdown(c.html);
      setMd((cur) => (cur.trim() ? cur + '\n\n' + converted : converted));
      toast(`Đã nhập ngữ pháp từ "${f.name}" — nhớ bấm Lưu`, 'sage', 3500);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Không đọc được file', 'coral');
    }
  };
  return (
    <div className="stack">
      <div className="between" style={{ flexWrap: 'wrap' }}>
        <div className="seg">
          <button className={cx(view === 'edit' && 'on')} onClick={() => setView('edit')}>
            <PenSquare size={14} /> Soạn
          </button>
          <button className={cx(view === 'split' && 'on')} onClick={() => setView('split')}>
            <Layers size={14} /> Song song
          </button>
          <button className={cx(view === 'preview' && 'on')} onClick={() => setView('preview')}>
            <Eye size={14} /> Xem như học sinh
          </button>
        </div>
        <div className="row">
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <FileUp size={16} /> Tải .docx
          </button>
          <input ref={fileRef} type="file" accept=".docx" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          <button
            className="btn primary"
            disabled={!dirty}
            onClick={() => {
              updateUnit(unit.id, { grammar: md });
              toast('Đã lưu phần Ngữ pháp', 'sage');
            }}
          >
            <Save size={16} /> Lưu
          </button>
        </div>
      </div>
      <div className={cx('grid', view === 'split' && 'grid-2')}>
        {view !== 'preview' && (
          <textarea
            className="textarea"
            style={{ minHeight: 480, fontFamily: 'var(--mono)', fontSize: 13.5 }}
            value={md}
            onChange={(e) => setMd(e.target.value)}
            placeholder={'# Tiêu đề\n\n## 1. Cấu trúc\n- **S + V(s/es)** …\n\n| Thể | Cấu trúc |\n|---|---|\n| Khẳng định | … |'}
          />
        )}
        {view !== 'edit' && (
          <div className="card" style={{ minHeight: 480 }}>
            {md.trim() ? <div className="prose" dangerouslySetInnerHTML={{ __html: html }} /> : <Empty icon={<BookOpen size={22} />} title="Chưa có nội dung ngữ pháp" />}
          </div>
        )}
      </div>
      <p className="tiny faint">Hỗ trợ Markdown: # tiêu đề, **đậm**, *nghiêng*, danh sách, bảng, &gt; ghi chú.</p>
    </div>
  );
}

function PracticeInfo({ unit, wordCount }: { unit: Unit; wordCount: number }) {
  const db = useDB();
  const attached = db.students.filter((s) => s.unitIds.includes(unit.id));
  const others = db.students.filter((s) => !s.unitIds.includes(unit.id));
  return (
    <div className="grid grid-2">
      <div className="card">
        <div className="card-title">
          <Repeat size={18} /> Luyện tập tự do
        </div>
        <p className="muted small mt-8">
          Học sinh được gắn Unit này có thể tự vào tab <b>Unit → Luyện tập</b> để ôn không giới hạn với đủ 3 dạng (Nối từ, Quiz, Viết từ) và Vòng sửa sai.
          Phiên luyện tập tự do <b>không tính điểm</b> và không ảnh hưởng tới mức độ thuộc từ mà giáo viên theo dõi.
        </p>
        <div className="divider" />
        <div className="row-wrap">
          <span className="chip">{wordCount} từ sẵn sàng</span>
          <span className="chip">{unit.grammar.trim() ? 'Có ngữ pháp tra cứu' : 'Chưa có ngữ pháp'}</span>
        </div>
      </div>
      <div className="card">
        <div className="card-title">
          <Users size={18} /> Học sinh đang được gắn Unit này
        </div>
        <div className="stack mt-16">
          {attached.length === 0 && <p className="small faint">Chưa có học sinh nào.</p>}
          {attached.map((s) => (
            <div key={s.id} className="between">
              <div className="row">
                <Avatar name={s.name} color={s.color} />
                <div>
                  <div style={{ fontWeight: 600 }}>{s.name}</div>
                  <div className="tiny faint">Lớp {s.grade}</div>
                </div>
              </div>
              <button className="btn sm ghost" onClick={() => updateStudent(s.id, { unitIds: s.unitIds.filter((x) => x !== unit.id) })}>
                Gỡ
              </button>
            </div>
          ))}
          {others.length > 0 && (
            <>
              <div className="divider" style={{ margin: '4px 0' }} />
              <div className="tiny faint">Gắn nhanh cho:</div>
              <div className="row-wrap">
                {others.map((s) => (
                  <button
                    key={s.id}
                    className="btn sm"
                    onClick={() => {
                      updateStudent(s.id, { unitIds: [...s.unitIds, unit.id] });
                      toast(`Đã gắn Unit cho ${s.name}`, 'sage');
                    }}
                  >
                    <Plus size={14} /> {s.name.split(' ').slice(-2).join(' ')}
                    {s.grade !== unit.grade && <span className="tiny faint"> (Lớp {s.grade})</span>}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
