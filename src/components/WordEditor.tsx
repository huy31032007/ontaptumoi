import { useState } from 'react';
import type { Pos, Word } from '../lib/types';
import { POS_LIST } from '../lib/types';
import { updateWord } from '../lib/actions';
import { Modal, toast } from './ui';
import { makeCloze } from '../lib/utils';

export function WordEditor({ word, onClose }: { word: Word; onClose: () => void }) {
  const [w, setW] = useState<Word>(word);
  const [ds, setDs] = useState(word.distractors.join(', '));
  const [clozeTouched, setClozeTouched] = useState(false);
  const set = <K extends keyof Word>(k: K, v: Word[K]) => setW((x) => ({ ...x, [k]: v }));
  const sourceChanged = w.example !== word.example || w.word !== word.word;
  const cloze = clozeTouched && w.cloze.includes('___') ? w.cloze : sourceChanged ? makeCloze(w.example, w.word) : w.cloze || makeCloze(w.example, w.word);
  const save = () => {
    if (!w.word.trim() || !w.meaning.trim()) {
      toast('Cần có từ tiếng Anh và nghĩa tiếng Việt', 'coral');
      return;
    }
    const finalCloze = cloze;
    updateWord(word.id, {
      word: w.word.trim(),
      pos: w.pos,
      ipa: w.ipa.trim(),
      meaning: w.meaning.trim(),
      topic: w.topic.trim(),
      example: w.example.trim(),
      cloze: finalCloze,
      distractors: ds.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3),
    });
    toast('Đã lưu thay đổi', 'sage');
    onClose();
  };
  return (
    <Modal
      title={`Sửa từ “${word.word}”`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Hủy
          </button>
          <button className="btn primary" onClick={save}>
            Lưu
          </button>
        </>
      }
    >
      <div className="grid grid-2">
        <div className="field">
          <label className="label">Từ tiếng Anh</label>
          <input className="input" value={w.word} onChange={(e) => set('word', e.target.value)} />
        </div>
        <div className="field">
          <label className="label">Từ loại</label>
          <select className="select" value={w.pos} onChange={(e) => set('pos', e.target.value as Pos)}>
            {POS_LIST.map((p) => (
              <option key={p.value} value={p.value}>
                {p.long}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label">Phiên âm IPA</label>
          <input className="input" value={w.ipa} onChange={(e) => set('ipa', e.target.value)} placeholder="/ˈpɪktʃə(r)/" />
        </div>
        <div className="field">
          <label className="label">Nghĩa tiếng Việt</label>
          <input className="input" value={w.meaning} onChange={(e) => set('meaning', e.target.value)} />
        </div>
        <div className="field">
          <label className="label">Chủ đề</label>
          <input className="input" value={w.topic} onChange={(e) => set('topic', e.target.value)} />
        </div>
        <div className="field">
          <label className="label">3 đáp án nhiễu (cách nhau bằng dấu phẩy)</label>
          <input className="input" value={ds} onChange={(e) => setDs(e.target.value)} />
        </div>
      </div>
      <div className="field mt-16">
        <label className="label">Câu ví dụ đầy đủ</label>
        <input className="input" value={w.example} onChange={(e) => set('example', e.target.value)} />
      </div>
      <div className="field mt-16">
        <label className="label">Câu khuyết từ (dùng “_______”)</label>
        <input className="input" value={w.cloze} onChange={(e) => {
            setClozeTouched(true);
            set('cloze', e.target.value);
          }} placeholder="She drew a beautiful _______ of her family." />
        <div className="hint">
          Xem trước: <i>{cloze || '— chưa tạo được, hãy nhập câu ví dụ có chứa từ —'}</i>
        </div>
      </div>
    </Modal>
  );
}
