import { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Brain, ChevronDown, ChevronUp, Dices, GripVertical, Hand, Layers, Library, ListChecks, Send, Shuffle, Sigma, BookOpen } from 'lucide-react';
import type { Mode, Student, Word } from '../lib/types';
import { MODE_META } from '../lib/types';
import { studentWordPool, unitLabel, unitShort, useDB } from '../lib/store';
import { createAssignment } from '../lib/actions';
import { selectWords, type SelectFilter } from '../lib/selection';
import { LevelChip, Modal, Switch, toast } from '../components/ui';
import { cx, letterHint } from '../lib/utils';
import { MATCH_MIN_PAIRS, MATCH_PAD_TO } from '../lib/engine';

type SourceType = 'one' | 'multi' | 'all';
type CountMode = '10' | '20' | 'all' | 'custom';

const EMPTY_STATS: Record<string, import('../lib/types').WordStat> = {};

const STEPS = ['Nguồn kiến thức', 'Số lượng & bộ lọc', 'Dạng bài (kéo thả)', 'Xem lại & phát hành'];

export function AssignWizard({ student, onClose }: { student: Student; onClose: () => void }) {
  const db = useDB();
  const stats = db.stats[student.id] || EMPTY_STATS;
  const units = db.units.filter((u) => student.unitIds.includes(u.id)).sort((a, b) => a.grade - b.grade || a.number - b.number);
  const personal = db.words.filter((w) => w.ownerStudentId === student.id);
  const [step, setStep] = useState(0);
  const [source, setSource] = useState<SourceType>(units.length ? 'one' : 'all');
  const [oneUnit, setOneUnit] = useState(units[0]?.id || '');
  const [multi, setMulti] = useState<string[]>(units.slice(0, 2).map((u) => u.id));
  const [countMode, setCountMode] = useState<CountMode>('10');
  const [custom, setCustom] = useState(15);
  const [filter, setFilter] = useState<SelectFilter>('smart');
  const [manual, setManual] = useState<string[]>([]);
  const [seed, setSeed] = useState(0);
  const [modes, setModes] = useState<{ mode: Mode; on: boolean }[]>([
    { mode: 'match', on: true },
    { mode: 'quiz', on: true },
    { mode: 'type', on: true },
  ]);
  const [modeWords, setModeWords] = useState<Partial<Record<Mode, string[]>>>({});
  const [openMode, setOpenMode] = useState<Mode | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [title, setTitle] = useState('');

  const pool: Word[] =
    source === 'one'
      ? db.words.filter((w) => w.unitId === oneUnit)
      : source === 'multi'
        ? db.words.filter((w) => w.unitId && multi.includes(w.unitId))
        : studentWordPool(db, student);

  const count = countMode === 'all' ? pool.length : countMode === 'custom' ? custom : Number(countMode);
  // Freeze the selection: only re-pick when the teacher changes an input — never because another tab
  // (e.g. a student answering) rewrote the database while the wizard is open.
  const sig = [source, oneUnit, multi.join(','), count, filter, manual.join(','), seed, pool.map((w) => w.id).join(',')].join('|');
  const selected = useMemo(
    () => selectWords(pool, stats, count, filter, manual),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sig],
  );
  const selectedIds = selected.map((w) => w.id);

  const sourceLabel =
    source === 'one'
      ? unitShort(db.units.find((u) => u.id === oneUnit))
      : source === 'multi'
        ? multi.map((id) => unitShort(db.units.find((u) => u.id === id))).join(' + ')
        : 'Tổng tất cả';

  const autoTitle =
    source === 'one'
      ? `Ôn tập ${unitLabel(db.units.find((u) => u.id === oneUnit)).replace(/^Lớp \d+ · /, '')}`
      : source === 'multi'
        ? `Tổng hợp ${multi.length} Unit`
        : 'Tổng ôn tất cả từ vựng';

  const enabled = modes.filter((m) => m.on).map((m) => m.mode);
  const wordsForMode = (m: Mode) => {
    const sub = modeWords[m];
    return sub ? selectedIds.filter((id) => sub.includes(id)) : selectedIds;
  };

  const canNext = [
    pool.length > 0 && (source !== 'multi' || multi.length > 0),
    selected.length > 0,
    enabled.length > 0 && enabled.every((m) => wordsForMode(m).length > 0),
    true,
  ];

  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= modes.length) return;
    setModes((ms) => {
      const a = ms.slice();
      const [x] = a.splice(from, 1);
      a.splice(to, 0, x);
      return a;
    });
  };

  const publish = () => {
    if (!selected.length || !enabled.length) return;
    const mw: Partial<Record<Mode, string[]>> = {};
    for (const m of enabled) {
      const sub = modeWords[m];
      if (sub) mw[m] = selectedIds.filter((id) => sub.includes(id));
    }
    // only words that appear in at least one enabled mode are part of the assignment
    const used = new Set(enabled.flatMap((m) => wordsForMode(m)));
    createAssignment({
      studentId: student.id,
      title: title.trim() || autoTitle,
      kind: 'standard',
      sourceLabel,
      wordIds: selectedIds.filter((id) => used.has(id)),
      modes: enabled,
      modeWordIds: mw,
      unitIds: source === 'one' ? [oneUnit] : source === 'multi' ? multi : units.map((u) => u.id),
      filterStrategy: filter,
    });
    toast(`Đã phát hành bài tập cho ${student.name} — học sinh sẽ thấy thông báo ngay`, 'sage', 3500);
    onClose();
  };

  return (
    <Modal
      wide
      title={`Giao bài tập · ${student.name}`}
      sub={`Lớp ${student.grade} · ${units.length} Unit được gắn · ${personal.length} từ riêng`}
      onClose={onClose}
      footer={
        <>
          <div className="grow small faint">
            {selected.length} từ · {enabled.map((m) => MODE_META[m].short).join(' → ') || 'chưa chọn dạng bài'}
          </div>
          {step > 0 && (
            <button className="btn" onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft size={16} /> Quay lại
            </button>
          )}
          {step < 3 ? (
            <button className="btn primary" disabled={!canNext[step]} onClick={() => setStep((s) => s + 1)}>
              Tiếp tục <ArrowRight size={16} />
            </button>
          ) : (
            <button className="btn primary" onClick={publish} disabled={!canNext[0] || !canNext[1] || !canNext[2]}>
              <Send size={16} /> Phát hành bài tập
            </button>
          )}
        </>
      }
    >
      <div className="stepper">
        {STEPS.map((s, i) => (
          <button
            key={s}
            className={cx(i === step && 'on', i < step && 'done')}
            onClick={() => {
              if (i <= step || canNext.slice(0, i).every(Boolean)) setStep(i);
            }}
          >
            <div className="n">Bước {i + 1}</div>
            <div className="t">{s}</div>
          </button>
        ))}
      </div>

      {step === 0 && (
        <div className="stack">
          <div className="grid grid-3">
            <button className={cx('choice-card', source === 'one' && 'on')} onClick={() => setSource('one')} disabled={!units.length}>
              <span className="ic">
                <BookOpen size={17} />
              </span>
              <span>
                <b>Một Unit</b>
                <div className="tiny muted">Ôn tập một Unit cụ thể</div>
              </span>
            </button>
            <button className={cx('choice-card', source === 'multi' && 'on')} onClick={() => setSource('multi')} disabled={units.length < 2}>
              <span className="ic">
                <Layers size={17} />
              </span>
              <span>
                <b>Cộng gộp nhiều Unit</b>
                <div className="tiny muted">Chọn nhiều Unit cùng lúc</div>
              </span>
            </button>
            <button className={cx('choice-card', source === 'all' && 'on')} onClick={() => setSource('all')}>
              <span className="ic">
                <Sigma size={17} />
              </span>
              <span>
                <b>Tổng tất cả</b>
                <div className="tiny muted">Mọi Unit + từ riêng của học sinh</div>
              </span>
            </button>
          </div>
          {units.length === 0 && (
            <div className="callout coral">
              <Library size={20} color="var(--coral)" />
              <span className="small">Học sinh chưa được gắn Unit nào. Vào tab “Học liệu” trong hồ sơ để gắn Unit theo lớp.</span>
            </div>
          )}
          {source === 'one' && (
            <div className="stack" style={{ gap: 8 }}>
              {units.map((u) => (
                <label key={u.id} className={cx('choice-card', oneUnit === u.id && 'on')}>
                  <input type="radio" name="one" checked={oneUnit === u.id} onChange={() => setOneUnit(u.id)} style={{ accentColor: 'var(--accent)' }} />
                  <span className="grow">
                    <b>{unitLabel(u)}</b>
                    <div className="tiny muted">{db.words.filter((w) => w.unitId === u.id).length} từ</div>
                  </span>
                </label>
              ))}
            </div>
          )}
          {source === 'multi' && (
            <div className="stack" style={{ gap: 8 }}>
              {units.map((u) => (
                <label key={u.id} className={cx('choice-card', multi.includes(u.id) && 'on')}>
                  <input
                    type="checkbox"
                    checked={multi.includes(u.id)}
                    onChange={(e) => setMulti((m) => (e.target.checked ? [...m, u.id] : m.filter((x) => x !== u.id)))}
                    style={{ accentColor: 'var(--accent)' }}
                  />
                  <span className="grow">
                    <b>{unitLabel(u)}</b>
                    <div className="tiny muted">{db.words.filter((w) => w.unitId === u.id).length} từ</div>
                  </span>
                </label>
              ))}
            </div>
          )}
          {source === 'all' && (
            <div className="callout sage">
              <Sigma size={20} color="var(--sage)" />
              <span className="small">
                Nguồn gồm <b>{pool.length} từ</b> từ {units.length} Unit và {personal.length} từ riêng của {student.name}.
              </span>
            </div>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="stack-lg">
          <div>
            <div className="label">Số lượng từ kiểm tra (nguồn có {pool.length} từ)</div>
            <div className="row-wrap">
              <div className="seg">
                {(['10', '20', 'all', 'custom'] as CountMode[]).map((c) => (
                  <button key={c} className={cx(countMode === c && 'on')} onClick={() => setCountMode(c)} disabled={filter === 'manual'}>
                    {c === 'all' ? 'Tất cả (Hết)' : c === 'custom' ? 'Custom' : `${c} từ`}
                  </button>
                ))}
              </div>
              {countMode === 'custom' && filter !== 'manual' && (
                <input
                  className="input sm"
                  type="number"
                  min={1}
                  max={pool.length}
                  value={custom}
                  onChange={(e) => setCustom(Math.max(1, Math.min(999, Number(e.target.value) || 1)))}
                  style={{ width: 100 }}
                  aria-label="Số lượng tùy chỉnh"
                />
              )}
            </div>
            {count > pool.length && filter !== 'manual' && <div className="hint">Nguồn chỉ có {pool.length} từ — sẽ giao toàn bộ.</div>}
          </div>
          <div>
            <div className="label">Bộ lọc thông minh</div>
            <div className="grid grid-3">
              <button className={cx('choice-card', filter === 'smart' && 'on')} onClick={() => setFilter('smart')}>
                <span className="ic">
                  <Brain size={17} />
                </span>
                <span>
                  <b>Ưu tiên chưa học / hay sai</b>
                  <div className="tiny muted">Mặc định — khuyên dùng</div>
                </span>
              </button>
              <button className={cx('choice-card', filter === 'random' && 'on')} onClick={() => setFilter('random')}>
                <span className="ic">
                  <Dices size={17} />
                </span>
                <span>
                  <b>Bốc ngẫu nhiên</b>
                  <div className="tiny muted">Chia đều giữa các Unit</div>
                </span>
              </button>
              <button
                className={cx('choice-card', filter === 'manual' && 'on')}
                onClick={() => {
                  setFilter('manual');
                  if (!manual.length) setManual(selectedIds);
                }}
              >
                <span className="ic">
                  <Hand size={17} />
                </span>
                <span>
                  <b>Tự tích chọn</b>
                  <div className="tiny muted">Chọn thủ công từng từ</div>
                </span>
              </button>
            </div>
          </div>
          {filter === 'manual' ? (
            <div>
              <div className="between mb-8">
                <div className="label" style={{ margin: 0 }}>
                  Tích chọn từ ({manual.filter((id) => pool.some((w) => w.id === id)).length}/{pool.length})
                </div>
                <div className="row">
                  <button className="btn sm ghost" onClick={() => setManual(pool.map((w) => w.id))}>
                    Chọn tất cả
                  </button>
                  <button className="btn sm ghost" onClick={() => setManual([])}>
                    Bỏ chọn
                  </button>
                </div>
              </div>
              <div className="word-pick">
                {pool.map((w) => {
                  const on = manual.includes(w.id);
                  return (
                    <label key={w.id} className={cx(on && 'on')}>
                      <input type="checkbox" checked={on} onChange={(e) => setManual((m) => (e.target.checked ? [...m, w.id] : m.filter((x) => x !== w.id)))} />
                      <span className="grow">
                        <b className="serif" style={{ fontSize: 15 }}>
                          {w.word}
                        </b>
                        <div className="tiny faint">{w.meaning}</div>
                      </span>
                      <span className="dot" style={{ background: stats[w.id]?.level === 'learning' ? 'var(--ochre)' : stats[w.id]?.level === 'mastered' ? 'var(--sage)' : 'var(--line-strong)' }} />
                    </label>
                  );
                })}
              </div>
            </div>
          ) : (
            <WordPreview words={selected} stats={stats} onReroll={filter === 'random' ? () => setSeed((s) => s + 1) : undefined} />
          )}
        </div>
      )}

      {step === 2 && (
        <div className="stack">
          <p className="small muted">Kéo thả (hoặc dùng mũi tên) để sắp xếp thứ tự. Bật/tắt từng dạng và tùy chỉnh danh sách câu hỏi bên trong.</p>
          <div className="mode-list">
            {modes.map((m, i) => {
              const ws = wordsForMode(m.mode);
              const open = openMode === m.mode;
              const pos = enabled.indexOf(m.mode);
              return (
                <div key={m.mode}>
                  <div
                    className={cx('mode-item', !m.on && 'off', drag === i && 'dragging', over === i && drag !== i && 'over')}
                    draggable
                    onDragStart={(e) => {
                      setDrag(i);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setOver(i);
                    }}
                    onDragLeave={() => setOver((o) => (o === i ? null : o))}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (drag !== null) reorder(drag, i);
                      setDrag(null);
                      setOver(null);
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      setOver(null);
                    }}
                  >
                    <span className="grip" aria-hidden>
                      <GripVertical size={18} />
                    </span>
                    <span className="mode-num">{m.on ? pos + 1 : '–'}</span>
                    <div className="grow">
                      <div style={{ fontWeight: 650 }}>{MODE_META[m.mode].label}</div>
                      <div className="tiny muted">
                        {MODE_META[m.mode].desc} · {ws.length} câu
                        {m.mode === 'match' && m.on && ws.length < MATCH_MIN_PAIRS && ` · tự thêm ${MATCH_PAD_TO - ws.length} từ mồi nhử để bảng đủ ${MATCH_PAD_TO} cặp`}
                      </div>
                    </div>
                    <button className="btn ghost icon sm" onClick={() => reorder(i, i - 1)} disabled={i === 0} aria-label="Lên">
                      <ArrowUp size={15} />
                    </button>
                    <button className="btn ghost icon sm" onClick={() => reorder(i, i + 1)} disabled={i === modes.length - 1} aria-label="Xuống">
                      <ArrowDown size={15} />
                    </button>
                    <button className="btn sm ghost" onClick={() => setOpenMode(open ? null : m.mode)} disabled={!m.on}>
                      <ListChecks size={15} /> Câu hỏi {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                    <Switch on={m.on} onChange={(v) => setModes((ms) => ms.map((x) => (x.mode === m.mode ? { ...x, on: v } : x)))} label={`Bật ${MODE_META[m.mode].label}`} />
                  </div>
                  {open && m.on && (
                    <div className="card tight flat" style={{ margin: '6px 0 4px 40px' }}>
                      <div className="between mb-8">
                        <span className="small" style={{ fontWeight: 650 }}>
                          Danh sách câu hỏi · {MODE_META[m.mode].label}
                        </span>
                        <div className="row">
                          <button className="btn sm ghost" onClick={() => setModeWords((mw) => ({ ...mw, [m.mode]: undefined }))}>
                            Tất cả
                          </button>
                          <button className="btn sm ghost" onClick={() => setModeWords((mw) => ({ ...mw, [m.mode]: [] }))}>
                            Bỏ hết
                          </button>
                        </div>
                      </div>
                      <div className="stack" style={{ gap: 6, maxHeight: 300, overflowY: 'auto' }}>
                        {selected.map((w) => {
                          const on = ws.includes(w.id);
                          return (
                            <label key={w.id} className="row" style={{ padding: '6px 8px', borderRadius: 10, background: on ? 'var(--accent-soft)' : 'transparent', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={on}
                                style={{ accentColor: 'var(--accent)' }}
                                onChange={(e) =>
                                  setModeWords((mw) => {
                                    const cur = mw[m.mode] ?? selectedIds;
                                    return { ...mw, [m.mode]: e.target.checked ? [...cur, w.id] : cur.filter((x) => x !== w.id) };
                                  })
                                }
                              />
                              <QuestionPreview mode={m.mode} w={w} />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {enabled.length === 0 && <div className="hint" style={{ color: 'var(--coral)' }}>Hãy bật ít nhất một dạng bài.</div>}
          {enabled.some((m) => wordsForMode(m).length === 0) && <div className="hint" style={{ color: 'var(--coral)' }}>Mỗi dạng bài đang bật cần ít nhất 1 câu hỏi.</div>}
          {(() => {
            const used = new Set(enabled.flatMap((m) => wordsForMode(m)));
            const unused = selected.filter((w) => !used.has(w.id));
            return unused.length > 0 ? (
              <div className="hint" style={{ color: 'var(--ochre)' }}>
                {unused.length} từ không nằm trong dạng bài nào ({unused.map((w) => w.word).join(', ')}) — sẽ không được giao.
              </div>
            ) : null;
          })()}
        </div>
      )}

      {step === 3 && (
        <div className="stack-lg">
          <div className="field">
            <label className="label">Tên bài tập</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={autoTitle} />
          </div>
          <div className="grid grid-3">
            <div className="card tight flat">
              <div className="tiny faint">Nguồn</div>
              <div style={{ fontWeight: 650 }}>{sourceLabel}</div>
            </div>
            <div className="card tight flat">
              <div className="tiny faint">Số từ · Bộ lọc</div>
              <div style={{ fontWeight: 650 }}>
                {selected.length} từ · {filter === 'smart' ? 'Ưu tiên hay sai' : filter === 'random' ? 'Ngẫu nhiên' : 'Thủ công'}
              </div>
            </div>
            <div className="card tight flat">
              <div className="tiny faint">Thứ tự dạng bài</div>
              <div style={{ fontWeight: 650 }}>{enabled.map((m, i) => `${i + 1}. ${MODE_META[m].short}`).join(' → ')}</div>
            </div>
          </div>
          <div className="callout sage">
            <span className="small">
              Học sinh sẽ: <b>Nhận bài (Accept)</b> → <b>Khởi động Flashcard 60 giây</b> → làm lượt chính theo thứ tự trên → <b>Vòng sửa sai</b> cho đến khi đạt <b>100%</b>.
            </span>
          </div>
          <WordPreview words={selected} stats={stats} />
        </div>
      )}
    </Modal>
  );
}

function WordPreview({ words, stats, onReroll }: { words: Word[]; stats: Record<string, import('../lib/types').WordStat>; onReroll?: () => void }) {
  const db = useDB();
  return (
    <div>
      <div className="between mb-8">
        <div className="label" style={{ margin: 0 }}>
          Xem trước danh sách sẽ giao ({words.length} từ)
        </div>
        {onReroll && (
          <button className="btn sm" onClick={onReroll}>
            <Shuffle size={14} /> Bốc lại
          </button>
        )}
      </div>
      <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}>
        <table className="table">
          <tbody>
            {words.map((w) => (
              <tr key={w.id}>
                <td className="word-cell" style={{ fontSize: 15 }}>
                  {w.word}
                </td>
                <td className="small">{w.meaning}</td>
                <td className="tiny faint hide-sm">{w.unitId ? unitShort(db.units.find((u) => u.id === w.unitId)) : 'Từ riêng'}</td>
                <td>
                  <LevelChip level={stats[w.id]?.level || 'new'} />
                </td>
              </tr>
            ))}
            {words.length === 0 && (
              <tr>
                <td className="small faint">Chưa có từ nào.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function QuestionPreview({ mode, w }: { mode: Mode; w: Word }) {
  if (mode === 'match')
    return (
      <span className="small">
        <b className="serif">{w.word}</b> ⇄ {w.meaning}
      </span>
    );
  if (mode === 'quiz')
    return (
      <span className="small">
        {w.meaning} <span className="pos">({w.pos})</span> → <b className="serif">{w.word}</b>
        <span className="tiny faint"> / {w.distractors.slice(0, 3).join(', ')}</span>
      </span>
    );
  const h = letterHint(w.word);
  return (
    <span className="small">
      {w.meaning} <span className="pos">({w.pos})</span> · <span style={{ fontFamily: 'var(--mono)' }}>{h.pattern}</span> ({h.letters} chữ cái)
      <div className="tiny faint">{w.cloze}</div>
    </span>
  );
}
