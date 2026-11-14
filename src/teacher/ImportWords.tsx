import { useRef, useState } from 'react';
import { ClipboardPaste, FileUp, Keyboard, Loader2, Plus, Sparkles, Trash2, Wand2, AlertTriangle, Bot, Cpu } from 'lucide-react';
import type { Pos } from '../lib/types';
import { POS_LIST } from '../lib/types';
import { getDB, useDB } from '../lib/store';
import { addWords } from '../lib/actions';
import {
  draftToWord,
  emptyDraft,
  enrichWords,
  extractWithClaude,
  parseDocxContent,
  parseFreeText,
  readDocx,
  describeApiError,
  type WordDraft,
} from '../lib/ai';
import { Modal, toast } from '../components/ui';
import { cx, normalizeAnswer, uid } from '../lib/utils';

type Source = 'manual' | 'docx' | 'paste';

export function ImportWords({
  unitId,
  ownerStudentId,
  topic,
  title,
  onClose,
}: {
  unitId: string | null;
  ownerStudentId: string | null;
  topic: string;
  title: string;
  onClose: () => void;
}) {
  const db = useDB();
  const [source, setSource] = useState<Source>('manual');
  const [drafts, setDrafts] = useState<WordDraft[]>(() => [emptyDraft({ topic }), emptyDraft({ topic }), emptyDraft({ topic })]);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [enriched, setEnriched] = useState<'claude' | 'local' | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [docxInfo, setDocxInfo] = useState<{ name: string; text: string } | null>(null);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const hasKey = !!db.settings.apiKey.trim();

  const existing = new Set(
    db.words.filter((w) => (unitId ? w.unitId === unitId : w.ownerStudentId === ownerStudentId)).map((w) => normalizeAnswer(w.word)),
  );

  const setDraft = (key: string, patch: Partial<WordDraft>) =>
    setDrafts((ds) =>
      ds.map((d) => {
        if (d.key !== key) return d;
        const next: WordDraft = { ...d, ...patch, flags: (d.flags || []).filter((f) => !(f in patch)) };
        // POS or headword changed after enrichment → regenerate what depended on it at save time
        if ((patch.pos !== undefined && patch.pos !== d.pos) || (patch.word !== undefined && patch.word !== d.word)) {
          next.distractors = [];
          if ((d.flags || []).includes('example') || patch.word !== undefined) {
            next.example = '';
            next.cloze = '';
          }
        }
        return next;
      }),
    );
  const filled = drafts.filter((d) => d.word.trim());

  const onFile = async (file?: File | null) => {
    if (!file) return;
    setBusy('Đang đọc file .docx…');
    setWarning(null);
    try {
      const content = await readDocx(file);
      let parsed = parseDocxContent(content);
      setDocxInfo({ name: file.name, text: content.text });
      if (parsed.length === 0 && hasKey) {
        setBusy('Không nhận dạng được bố cục — đang nhờ Claude trích xuất…');
        parsed = await extractWithClaude(content.text, db.settings.apiKey, db.settings.model);
      }
      if (parsed.length === 0) {
        toast('Không tìm thấy từ vựng trong file. Hãy thử định dạng "word (n) /ipa/: nghĩa" mỗi dòng.', 'coral', 4500);
      } else {
        setDrafts(parsed.map((d) => ({ ...d, topic: d.topic || topic })));
        setEnriched(null);
        toast(`Đã trích xuất ${parsed.length} từ từ "${file.name}"`, 'sage');
      }
    } catch (e) {
      toast(describeApiError(e), 'coral', 4500);
    } finally {
      setBusy(null);
    }
  };

  const reExtractWithClaude = async () => {
    if (!docxInfo) return;
    setBusy('Claude đang đọc lại tài liệu…');
    try {
      const parsed = await extractWithClaude(docxInfo.text, db.settings.apiKey, db.settings.model);
      if (parsed.length) {
        setDrafts(parsed.map((d) => ({ ...d, topic })));
        setEnriched(null);
        toast(`Claude tìm thấy ${parsed.length} từ`, 'sage');
      } else toast('Claude không tìm thấy từ vựng nào', 'coral');
    } catch (e) {
      toast(describeApiError(e), 'coral', 4500);
    } finally {
      setBusy(null);
    }
  };

  const onPasteParse = () => {
    const parsed = parseFreeText(paste);
    if (!parsed.length) {
      toast('Không nhận dạng được dòng nào. Mỗi dòng một từ, ví dụ: "picture (n): bức tranh"', 'coral', 4000);
      return;
    }
    setDrafts(parsed.map((d) => ({ ...d, topic })));
    setEnriched(null);
    toast(`Đã nhận dạng ${parsed.length} từ`, 'sage');
  };

  const enrich = async (): Promise<WordDraft[] | null> => {
    if (!filled.length) {
      toast('Hãy nhập ít nhất một từ', 'coral');
      return null;
    }
    setWarning(null);
    setBusy(hasKey ? 'Claude đang chuẩn hóa & làm giàu từ vựng…' : 'Smart Local AI đang làm giàu dữ liệu…');
    try {
      const res = await enrichWords(filled, {
        apiKey: db.settings.apiKey,
        model: db.settings.model,
        bank: getDB().words,
        unitTopic: topic,
        onProgress: (_d, _t, label) => setBusy(label),
      });
      setDrafts(res.drafts);
      setEnriched(res.source);
      if (res.warning) setWarning(res.warning);
      toast(res.source === 'claude' ? `Claude đã làm giàu ${res.drafts.length} từ ✨` : `Smart Local AI đã điền ${res.drafts.length} từ`, 'sage');
      return res.drafts;
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    let list = filled;
    const needs = list.some((d) => !d.cloze || d.distractors.length < 3 || !d.pos);
    if (needs) {
      const res = await enrich();
      if (!res) return;
      list = res;
    }
    const missingMeaning = list.filter((d) => !d.meaning.trim());
    if (missingMeaning.length) {
      toast(`Còn ${missingMeaning.length} từ chưa có nghĩa tiếng Việt — vui lòng điền trước khi lưu.`, 'coral', 4000);
      setDrafts(list);
      return;
    }
    const seen = new Set(existing);
    const fresh = list.filter((d) => {
      const k = normalizeAnswer(d.word);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const dup = list.length - fresh.length;
    addWords(fresh.map((d) => draftToWord(d, { unitId, ownerStudentId, topic }, uid('w'))));
    toast(`Đã lưu ${fresh.length} từ vào ${unitId ? 'Kho Chung' : 'hồ sơ học sinh'}${dup ? ` · bỏ qua ${dup} từ trùng` : ''}`, 'sage', 3500);
    onClose();
  };

  return (
    <Modal
      wide
      title={title}
      sub="Nhập từ mới bằng tay, tải file .docx hoặc dán văn bản. Sau đó bấm “Chuẩn hóa & Làm giàu” để tự điền từ loại, IPA, nghĩa, câu khuyết từ và đáp án nhiễu."
      onClose={onClose}
      footer={
        <>
          <div className="grow small faint row">
            {hasKey ? <Bot size={15} /> : <Cpu size={15} />}
            {hasKey ? `Claude API · ${db.settings.model}` : 'Chưa có API key — dùng Smart Local AI Fallback'}
          </div>
          <button className="btn" onClick={onClose}>
            Hủy
          </button>
          <button className="btn" onClick={() => void enrich()} disabled={!!busy || !filled.length}>
            <Sparkles size={16} /> Chuẩn hóa & Làm giàu từ vựng bằng Claude AI
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!!busy || !filled.length}>
            Duyệt & Lưu {filled.length ? `${filled.length} từ` : ''}
          </button>
        </>
      }
    >
      <div className="seg mb-16">
        <button className={cx(source === 'manual' && 'on')} onClick={() => setSource('manual')}>
          <Keyboard size={15} /> Gõ tay
        </button>
        <button className={cx(source === 'docx' && 'on')} onClick={() => setSource('docx')}>
          <FileUp size={15} /> Tải file .docx
        </button>
        <button className={cx(source === 'paste' && 'on')} onClick={() => setSource('paste')}>
          <ClipboardPaste size={15} /> Dán danh sách
        </button>
      </div>

      {source === 'docx' && (
        <div
          className={cx('dropzone mb-16', over && 'over')}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void onFile(e.dataTransfer.files?.[0]);
          }}
        >
          <FileUp size={26} color="var(--accent)" />
          <div style={{ fontWeight: 650 }} className="mt-8">
            Kéo thả file .docx vào đây hoặc bấm để chọn
          </div>
          <div className="small muted mt-8">Hỗ trợ bảng (Từ | Loại | Phiên âm | Nghĩa) hoặc từng dòng “word (n) /ipa/: nghĩa”. Xử lý ngay trên trình duyệt.</div>
          {docxInfo && <div className="chip sage mt-16">📄 {docxInfo.name}</div>}
          <input ref={fileRef} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
        </div>
      )}
      {source === 'docx' && docxInfo && hasKey && (
        <div className="mb-16">
          <button className="btn sm" onClick={() => void reExtractWithClaude()} disabled={!!busy}>
            <Wand2 size={14} /> Kết quả chưa đúng? Để Claude đọc lại toàn bộ file
          </button>
        </div>
      )}

      {source === 'paste' && (
        <div className="mb-16">
          <textarea
            className="textarea"
            placeholder={'Mỗi dòng một từ, ví dụ:\npicture (n) /ˈpɪktʃə(r)/: bức tranh\nhang out - đi chơi\nsustainable'}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="row mt-8">
            <button className="btn sm dark" onClick={onPasteParse} disabled={!paste.trim()}>
              Nhận dạng danh sách
            </button>
            <span className="tiny faint">Có thể chỉ dán từ tiếng Anh — phần còn lại AI sẽ điền.</span>
          </div>
        </div>
      )}

      {busy && (
        <div className="callout sage mb-16" style={{ padding: 14 }}>
          <Loader2 size={18} className="spin" style={{ animation: 'spin 1s linear infinite' }} />
          <span className="small">{busy}</span>
        </div>
      )}
      {warning && (
        <div className="callout coral mb-16" style={{ padding: 14 }}>
          <AlertTriangle size={18} color="var(--coral)" />
          <span className="small">{warning}</span>
        </div>
      )}
      {enriched && (
        <div className="row mb-8">
          <span className={cx('chip', enriched === 'claude' ? 'accent' : 'blue')}>
            {enriched === 'claude' ? <Sparkles size={12} /> : <Cpu size={12} />}
            {enriched === 'claude' ? 'Đã làm giàu bằng Claude' : 'Đã làm giàu bằng Smart Local AI'}
          </span>
          <span className="tiny faint">Ô viền vàng là trường tự đoán — hãy kiểm tra lại.</span>
        </div>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th style={{ minWidth: 140 }}>Từ vựng</th>
              <th style={{ width: 110 }}>Từ loại</th>
              <th style={{ minWidth: 120 }}>IPA</th>
              <th style={{ minWidth: 160 }}>Nghĩa tiếng Việt</th>
              <th style={{ minWidth: 110 }}>Chủ đề</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {drafts.map((d) => {
              const dup = d.word.trim() && existing.has(normalizeAnswer(d.word));
              const f = new Set(d.flags || []);
              return (
                <tr key={d.key}>
                  <td>
                    <input className="input sm" value={d.word} onChange={(e) => setDraft(d.key, { word: e.target.value })} placeholder="picture" aria-label="Từ vựng" />
                    {dup && <div className="tiny" style={{ color: 'var(--ochre)' }}>Đã có trong {unitId ? 'Unit' : 'hồ sơ'} — sẽ bỏ qua</div>}
                    {d.cloze && <div className="tiny faint mt-8" style={{ maxWidth: 260 }}>“{d.cloze}”</div>}
                    {d.distractors.length > 0 && <div className="tiny faint">Nhiễu: {d.distractors.join(', ')}</div>}
                  </td>
                  <td>
                    <select className={cx('select sm', f.has('pos') && 'flag')} value={d.pos} onChange={(e) => setDraft(d.key, { pos: e.target.value as Pos })} aria-label="Từ loại">
                      <option value="">—</option>
                      {POS_LIST.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input className={cx('input sm', f.has('ipa') && 'flag')} value={d.ipa} onChange={(e) => setDraft(d.key, { ipa: e.target.value })} placeholder="/…/" aria-label="IPA" />
                  </td>
                  <td>
                    <input className={cx('input sm', f.has('meaning') && 'flag')} value={d.meaning} onChange={(e) => setDraft(d.key, { meaning: e.target.value })} placeholder="bức tranh" aria-label="Nghĩa" />
                  </td>
                  <td>
                    <input className="input sm" value={d.topic} onChange={(e) => setDraft(d.key, { topic: e.target.value })} aria-label="Chủ đề" />
                  </td>
                  <td>
                    <button className="btn ghost icon sm danger" onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))} aria-label="Xóa dòng">
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button className="btn sm mt-16" onClick={() => setDrafts((ds) => [...ds, emptyDraft({ topic })])}>
        <Plus size={15} /> Thêm dòng
      </button>
    </Modal>
  );
}
