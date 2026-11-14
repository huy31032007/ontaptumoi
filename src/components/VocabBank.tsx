import { useMemo, useState } from 'react';
import { Pencil, Search, Trash2, BookMarked } from 'lucide-react';
import type { Unit, Word, WordLevel, WordStat } from '../lib/types';
import { POS_LIST } from '../lib/types';
import { unitShort } from '../lib/store';
import { Empty, LevelChip, SpeakButton } from './ui';
import { fold } from '../lib/utils';

export interface VocabBankProps {
  words: Word[];
  units: Unit[];
  stats?: Record<string, WordStat>;
  student?: boolean;
  showUnit?: boolean;
  onEdit?: (w: Word) => void;
  onDelete?: (w: Word) => void;
  initialUnit?: string;
  pageSize?: number;
}

/** Instant search + filter by Unit / Topic / POS / Mastery level. */
export function VocabBank({ words, units, stats, student, showUnit = true, onEdit, onDelete, initialUnit = '', pageSize = 60 }: VocabBankProps) {
  const [q, setQ] = useState('');
  const [unit, setUnit] = useState(initialUnit);
  const [topic, setTopic] = useState('');
  const [pos, setPos] = useState('');
  const [level, setLevel] = useState<'' | WordLevel>('');
  const [sort, setSort] = useState<'az' | 'new' | 'wrong'>('az');
  const [limit, setLimit] = useState(pageSize);

  const unitMap = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const topics = useMemo(() => Array.from(new Set(words.map((w) => w.topic).filter(Boolean))).sort(), [words]);
  const unitOptions = useMemo(() => {
    const ids = new Set(words.map((w) => w.unitId || '__personal'));
    return Array.from(ids).map((id) => ({ id, label: id === '__personal' ? 'Từ riêng' : unitShort(unitMap.get(id)) + ' · ' + (unitMap.get(id)?.title || '') }));
  }, [words, unitMap]);

  const levelOf = (id: string): WordLevel => stats?.[id]?.level || 'new';

  const filtered = useMemo(() => {
    const fq = fold(q.trim());
    let list = words.filter((w) => {
      if (fq && !fold(w.word).includes(fq) && !fold(w.meaning).includes(fq)) return false;
      if (unit && (w.unitId || '__personal') !== unit) return false;
      if (topic && w.topic !== topic) return false;
      if (pos && w.pos !== pos) return false;
      if (level && stats && levelOf(w.id) !== level) return false;
      return true;
    });
    list = list.slice().sort((a, b) => {
      if (sort === 'new') return b.createdAt - a.createdAt;
      if (sort === 'wrong') return (stats?.[b.id]?.wrongTotal || 0) - (stats?.[a.id]?.wrongTotal || 0);
      return a.word.localeCompare(b.word);
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, q, unit, topic, pos, level, sort, stats]);

  const counts = useMemo(() => {
    const c = { new: 0, learning: 0, mastered: 0 };
    if (stats) words.forEach((w) => c[levelOf(w.id)]++);
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, stats]);

  return (
    <div className="stack">
      <div className="row-wrap">
        <div className="search grow" style={{ minWidth: 220 }}>
          <Search size={16} />
          <input className="input" placeholder="Tìm bằng từ tiếng Anh hoặc nghĩa tiếng Việt…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm kiếm từ vựng" />
        </div>
        <select className="select" style={{ width: 'auto', minWidth: 150 }} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Lọc theo Unit">
          <option value="">Tất cả Unit</option>
          {unitOptions.map((u) => (
            <option key={u.id} value={u.id}>
              {u.label}
            </option>
          ))}
        </select>
        <select className="select" style={{ width: 'auto', minWidth: 130 }} value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Lọc theo chủ đề">
          <option value="">Mọi chủ đề</option>
          {topics.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select className="select" style={{ width: 'auto', minWidth: 120 }} value={pos} onChange={(e) => setPos(e.target.value)} aria-label="Lọc theo loại từ">
          <option value="">Mọi loại từ</option>
          {POS_LIST.map((p) => (
            <option key={p.value} value={p.value}>
              {p.long}
            </option>
          ))}
        </select>
      </div>
      {stats && (
        <div className="row-wrap">
          <div className="seg">
            <button className={level === '' ? 'on' : ''} onClick={() => setLevel('')}>
              Tất cả · {words.length}
            </button>
            <button className={level === 'new' ? 'on' : ''} onClick={() => setLevel('new')}>
              <span className="dot" style={{ background: 'var(--ink-3)' }} /> Chưa học{student ? '' : ' 0%'} · {counts.new}
            </button>
            <button className={level === 'learning' ? 'on' : ''} onClick={() => setLevel('learning')}>
              <span className="dot" style={{ background: 'var(--ochre)' }} /> {student ? 'Đang ôn' : 'Đang học · hay sai 50%'} · {counts.learning}
            </button>
            <button className={level === 'mastered' ? 'on' : ''} onClick={() => setLevel('mastered')}>
              <span className="dot" style={{ background: 'var(--sage)' }} /> Đã thuộc{student ? '' : ' 100%'} · {counts.mastered}
            </button>
          </div>
          <div className="grow" />
          <select className="select sm" style={{ width: 'auto' }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sắp xếp">
            <option value="az">A → Z</option>
            <option value="new">Mới thêm</option>
            {!student && <option value="wrong">Sai nhiều nhất</option>}
          </select>
        </div>
      )}
      <div className="small faint">{filtered.length} từ</div>
      {filtered.length === 0 ? (
        <div className="card flat">
          <Empty icon={<BookMarked size={24} />} title="Không tìm thấy từ nào">
            Thử bỏ bớt bộ lọc hoặc tìm bằng từ khác nhé.
          </Empty>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Từ vựng</th>
                <th>Loại</th>
                <th className="hide-sm">Phiên âm</th>
                <th>Nghĩa</th>
                {showUnit && <th className="hide-sm">Unit · Chủ đề</th>}
                {stats && <th>Mức độ</th>}
                {(onEdit || onDelete) && <th />}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, limit).map((w) => (
                <tr key={w.id}>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <SpeakButton text={w.word} size={15} />
                      <span className="word-cell">{w.word}</span>
                    </div>
                  </td>
                  <td>
                    <span className="pos">{w.pos}</span>
                  </td>
                  <td className="hide-sm">
                    <span className="ipa">{w.ipa}</span>
                  </td>
                  <td>{w.meaning || <span className="chip ochre">thiếu nghĩa</span>}</td>
                  {showUnit && (
                    <td className="hide-sm">
                      <div className="small">{w.unitId ? unitShort(unitMap.get(w.unitId)) : 'Từ riêng'}</div>
                      <div className="tiny faint">{w.topic}</div>
                    </td>
                  )}
                  {stats && (
                    <td>
                      <LevelChip level={levelOf(w.id)} student={student} />
                      {!student && (stats[w.id]?.wrongTotal || 0) > 0 && <div className="tiny faint mt-8">sai {stats[w.id].wrongTotal} lần</div>}
                    </td>
                  )}
                  {(onEdit || onDelete) && (
                    <td className="nowrap" style={{ textAlign: 'right' }}>
                      {onEdit && (
                        <button className="btn ghost icon sm" onClick={() => onEdit(w)} aria-label={`Sửa ${w.word}`}>
                          <Pencil size={15} />
                        </button>
                      )}
                      {onDelete && (
                        <button className="btn ghost icon sm danger" onClick={() => onDelete(w)} aria-label={`Xóa ${w.word}`}>
                          <Trash2 size={15} />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > limit && (
        <div className="center">
          <button className="btn" onClick={() => setLimit((l) => l + pageSize)}>
            Xem thêm {Math.min(pageSize, filtered.length - limit)} từ
          </button>
        </div>
      )}
    </div>
  );
}
