import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Flame, Lightbulb, PenLine, RotateCcw, Sparkles, Timer, X } from 'lucide-react';
import type { Mode, RunPlan, RunState, Word } from '../lib/types';
import { MODE_META } from '../lib/types';
import { getDB, useDB } from '../lib/store';
import { saveRunState } from '../lib/actions';
import * as E from '../lib/engine';
import { audio, speak } from '../lib/audio';
import { SpeakButton, toast } from '../components/ui';
import { Flashcards } from './Flashcards';
import { BLANK_TOKEN, cx, letterHint, pick } from '../lib/utils';

const PRAISE = ['Chính xác!', 'Tuyệt vời!', 'Giỏi lắm!', 'Chuẩn luôn!', 'Nhớ tốt quá!', 'Xuất sắc!'];
const COMFORT = [
  'Chưa đúng — không sao, mình cùng ghi nhớ nhé!',
  'Gần rồi! Từ này sẽ quay lại để bạn chinh phục.',
  'Sai một chút thôi — não bạn đang học đấy!',
  'Không sao cả, đọc lại đáp án một lần nhé.',
];

interface Props {
  runKey: string;
  title: string;
  scored: boolean;
  onExit: () => void;
  onScoringStart?: () => void;
  onDone: (plan: RunPlan, state: RunState) => void;
}

function sfxOn() {
  return getDB().settings.sfx;
}
function say(text: string) {
  const s = getDB().settings;
  if (s.autoSpeak) speak(text, s.voice);
}

export function RunPlayer({ runKey, title, scored, onExit, onScoringStart, onDone }: Props) {
  const db = useDB();
  const run = db.runs[runKey];
  const words = useMemo(() => new Map(db.words.map((w) => [w.id, w])), [db.words]);
  const doneFired = useRef(false);

  const commit = useCallback((s: RunState) => saveRunState(runKey, s), [runKey]);

  useEffect(() => {
    if (run && run.state.phase === 'done' && !doneFired.current) {
      doneFired.current = true;
      onDone(run.plan, run.state);
    }
  }, [run, onDone]);

  // every word of this run was deleted by the teacher → close the run instead of dead-ending
  const allGone = !!run && run.plan.wordIds.every((id) => !words.has(id));
  useEffect(() => {
    if (run && allGone && run.state.phase !== 'done') commit({ ...run.state, answered: null, phase: 'done', finishedAt: Date.now() });
  }, [run, allGone, commit]);

  if (!run) return null;
  const { plan, state } = run;
  const missingWords = plan.wordIds.filter((id) => !words.has(id));
  if (plan.wordIds.length === 0 || missingWords.length === plan.wordIds.length) {
    return (
      <div className="run">
        <div className="q-card center">
          <h2 className="serif">Bài tập này không còn từ nào</h2>
          <p className="muted mt-8">Có thể giáo viên vừa xóa các từ trong bài. Hãy quay lại trang chính nhé.</p>
          <button className="btn primary mt-24" onClick={onExit}>
            Quay lại
          </button>
        </div>
      </div>
    );
  }

  const prog = E.progress(plan, state);
  const mode = E.currentMode(plan, state);

  return (
    <div className="run">
      <div className="run-head">
        <button className="btn ghost icon" onClick={onExit} aria-label="Thoát (bài làm được lưu tự động)" title="Thoát — bài làm được lưu tự động">
          <ArrowLeft size={18} />
        </button>
        <div className="grow">
          <div className="between">
            <div className="small" style={{ fontWeight: 650 }}>
              {title}
            </div>
            <div className="row">
              {state.streak >= 3 && (
                <span className="streak" key={state.streak}>
                  <Flame size={13} /> {state.streak}
                </span>
              )}
              <span className="tiny faint">{prog.label}</span>
            </div>
          </div>
          <div className={cx('bar thin mt-8', (state.phase === 'loop' || state.phase === 'interlude') && 'sage')}>
            <i style={{ width: `${Math.round(prog.pct * 100)}%` }} />
          </div>
        </div>
      </div>

      <Steps plan={plan} state={state} />

      {state.phase === 'warmup' && (
        <Warmup
          plan={plan}
          state={state}
          words={words}
          scored={scored}
          onStart={() => {
            commit(E.startScoring(state, plan, Date.now()));
            onScoringStart?.();
          }}
          onExtend={() => commit(E.extendWarmup(state, 60))}
        />
      )}

      {state.phase === 'main' && mode === 'match' && <MatchView key={`m${state.matchPage}`} plan={plan} state={state} words={words} commit={commit} />}

      {(state.phase === 'main' || state.phase === 'loop') && mode && mode !== 'match' && (
        <QuestionView plan={plan} state={state} words={words} commit={commit} />
      )}

      {state.phase === 'interlude' && <Interlude plan={plan} state={state} words={words} onGo={() => commit(E.startLoop(state, Date.now()))} />}
    </div>
  );
}

// ───────────────────────── Steps (endowed progress) ─────────────────────────
function Steps({ plan, state }: { plan: RunPlan; state: RunState }) {
  const items: { key: string; label: string; status: 'done' | 'on' | 'todo' }[] = [];
  items.push({ key: 'w', label: 'Khởi động', status: state.phase === 'warmup' ? 'on' : 'done' });
  plan.modes.forEach((m, i) => {
    const has = m === 'match' ? plan.matchPages.length > 0 : (plan.order[m]?.length || 0) > 0;
    if (!has) return;
    let status: 'done' | 'on' | 'todo' = 'todo';
    if (state.phase === 'main') status = i < state.modeIdx ? 'done' : i === state.modeIdx ? 'on' : 'todo';
    else if (state.phase !== 'warmup') status = 'done';
    items.push({ key: m, label: MODE_META[m].short, status });
  });
  if (state.firstMissed.length || state.phase === 'loop' || state.phase === 'interlude')
    items.push({ key: 'l', label: `Sửa sai${state.retryCount > 1 ? ` · lượt ${state.retryCount}` : ''}`, status: state.phase === 'loop' || state.phase === 'interlude' ? 'on' : state.phase === 'done' ? 'done' : 'todo' });
  items.push({ key: 'd', label: '100%', status: state.phase === 'done' ? 'on' : 'todo' });
  return (
    <div className="run-steps">
      {items.map((it) => (
        <span key={it.key} className={cx('run-step', it.status === 'on' && 'on', it.status === 'done' && 'done')}>
          {it.status === 'done' && <Check size={12} />}
          {it.label}
        </span>
      ))}
    </div>
  );
}

// ───────────────────────── Warm-up flashcards (60 s) ─────────────────────────
function Warmup({
  plan,
  state,
  words,
  scored,
  onStart,
  onExtend,
}: {
  plan: RunPlan;
  state: RunState;
  words: Map<string, Word>;
  scored: boolean;
  onStart: () => void;
  onExtend: () => void;
}) {
  const list = plan.wordIds.map((id) => words.get(id)).filter((w): w is Word => !!w);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const total = state.warmupSeconds;
  const remain = Math.max(0, Math.ceil(total - (now - state.warmupStartedAt) / 1000));
  const pct = remain / total;
  const r = 28;
  const c = 2 * Math.PI * r;
  const over = remain === 0;
  return (
    <div className="fade-in stack-lg">
      <div className="card">
        <div className="between" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="eyebrow">Khởi động · không tính điểm</div>
            <h2 className="serif" style={{ fontSize: 26, fontWeight: 500 }}>
              Lướt nhanh {list.length} từ trước khi bắt đầu
            </h2>
            <p className="muted small mt-8">
              Lật thẻ để xem nghĩa, nghe phát âm. Dùng phím <span className="kbd">←</span> <span className="kbd">→</span> và <span className="kbd">Space</span>.
            </p>
          </div>
          <div className="countdown" aria-label={`Còn ${remain} giây`}>
            <svg width="64" height="64">
              <circle cx="32" cy="32" r={r} fill="none" stroke="var(--margin)" strokeWidth="5" />
              <circle
                cx="32"
                cy="32"
                r={r}
                fill="none"
                stroke={over ? 'var(--sage)' : 'var(--accent)'}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={c * (1 - pct)}
                style={{ transition: 'stroke-dashoffset 0.25s linear' }}
              />
            </svg>
            <b>{over ? <Check size={22} color="var(--sage)" /> : remain}</b>
          </div>
        </div>
      </div>
      <Flashcards words={list} />
      <div className="row-wrap" style={{ justifyContent: 'center' }}>
        {state.warmupSeconds < 120 && (
          <button className="btn" onClick={onExtend}>
            <Timer size={16} /> Xem qua từ vựng (2 phút)
          </button>
        )}
        <button className={cx('btn primary lg', over && 'pulse')} onClick={onStart}>
          {scored ? 'Bắt đầu tính điểm' : 'Bắt đầu luyện tập'} <ArrowRight size={18} />
        </button>
      </div>
      {over && <p className="center small muted">Sẵn sàng rồi! Bạn có thể xem thêm hoặc bắt đầu bất cứ lúc nào.</p>}
    </div>
  );
}

// ───────────────────────── Matching board ─────────────────────────
function MatchView({ plan, state, words, commit }: { plan: RunPlan; state: RunState; words: Map<string, Word>; commit: (s: RunState) => void }) {
  const page = plan.matchPages[state.matchPage] || [];
  const right = plan.matchRight[state.matchPage] || [];
  const [selL, setSelL] = useState<string | null>(null);
  const [selR, setSelR] = useState<string | null>(null);
  const [bad, setBad] = useState<string[]>([]);
  const complete = E.matchPageComplete(plan, state, (id) => words.has(id));
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    if (!complete) return;
    const t = setTimeout(() => commit(E.matchNextPage(plan, latest.current, Date.now())), 900);
    return () => clearTimeout(t);
  }, [complete, plan, commit]);

  const attempt = (l: string, r: string) => {
    const out = E.matchAttempt(plan, state, words, l, r, Date.now());
    commit(out.state);
    setSelL(null);
    setSelR(null);
    if (out.correct) {
      if (sfxOn()) audio.correct(Math.min(out.state.streak - 1, 5));
      say(words.get(l)!.word);
    } else {
      if (sfxOn()) audio.wrong();
      setBad(['L:' + l, 'R:' + r]);
      setTimeout(() => setBad([]), 550);
    }
  };

  const clickL = (id: string) => {
    if (state.matchDone.includes('L:' + id)) return;
    if (sfxOn()) audio.tap();
    if (selR) attempt(id, selR);
    else setSelL(selL === id ? null : id);
  };
  const clickR = (id: string) => {
    if (state.matchDone.includes('R:' + id)) return;
    if (sfxOn()) audio.tap();
    if (selL) attempt(selL, id);
    else setSelR(selR === id ? null : id);
  };

  return (
    <div className="q-card">
      <div className="between mb-16">
        <div>
          <div className="q-label">Bảng nối từ{plan.matchPages.length > 1 ? ` · Trang ${state.matchPage + 1}/${plan.matchPages.length}` : ''}</div>
          <div className="muted small">Chọn một từ tiếng Anh rồi chọn nghĩa tương ứng.</div>
        </div>
        {complete && (
          <span className="chip sage">
            <Check size={13} /> Hoàn thành trang
          </span>
        )}
      </div>
      <div className="match-board">
        <div className="match-col">
          {page.map((id) => {
            const w = words.get(id);
            if (!w) return null;
            const done = state.matchDone.includes('L:' + id);
            return (
              <button
                key={id}
                className={cx('match-card en', done && 'ok', selL === id && 'sel', bad.includes('L:' + id) && 'bad')}
                onClick={() => clickL(id)}
                disabled={done}
              >
                {done && <Check size={16} />}
                {w.word}
              </button>
            );
          })}
        </div>
        <div className="match-col">
          {right.map((id) => {
            const w = words.get(id);
            if (!w) return null;
            const done = state.matchDone.includes('R:' + id);
            return (
              <button
                key={id}
                className={cx('match-card', done && 'ok', selR === id && 'sel', bad.includes('R:' + id) && 'bad')}
                onClick={() => clickR(id)}
                disabled={done}
              >
                {w.meaning}
              </button>
            );
          })}
        </div>
      </div>
      {complete && (
        <div className="center mt-24">
          <button className="btn primary" onClick={() => commit(E.matchNextPage(plan, state, Date.now()))}>
            Tiếp tục <ArrowRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Quiz + Typing (main & Mastery Loop) ─────────────────────────
function QuestionView({ plan, state, words, commit }: { plan: RunPlan; state: RunState; words: Map<string, Word>; commit: (s: RunState) => void }) {
  const wordId = E.currentWordId(plan, state);
  const w = wordId ? words.get(wordId) : undefined;
  const answered = state.answered;
  const allWords = useMemo(() => Array.from(words.values()), [words]);
  const mode: Mode | null = answered ? answered.mode : E.currentMode(plan, state);
  const inLoop = state.phase === 'loop';
  const latest = useRef(state);
  latest.current = state;

  const goNext = useCallback(() => {
    const s = latest.current;
    if (!s.answered) return;
    commit(E.next(plan, s, Date.now()));
  }, [plan, commit]);

  // skip a word the teacher deleted mid-run so the session can never get stuck
  useEffect(() => {
    if (wordId && !w) commit(E.skipMissing(plan, latest.current, wordId, Date.now()));
  }, [wordId, w, plan, commit]);

  // Enter → continue; auto-continue after a correct answer (keeps flow)
  useEffect(() => {
    if (!answered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.repeat) return; // a held Enter must not skip the correction screen
        goNext();
      }
    };
    const t = answered.correct ? setTimeout(goNext, 1300) : undefined;
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (t) clearTimeout(t);
    };
  }, [answered, goNext]);

  if (!w || !mode || mode === 'match') return null;

  const submit = (given: string) => {
    const s = E.answer(plan, latest.current, words, given, Date.now());
    if (s === latest.current) return;
    commit(s);
    if (s.answered?.correct) {
      if (sfxOn()) audio.correct(Math.min(s.streak - 1, 5));
      say(w.word);
      if (s.streak === 5 || s.streak === 10 || s.streak === 20) toast(`🔥 ${s.streak} câu đúng liên tiếp! Bạn đang vào "flow" rồi đấy!`, 'sage');
    } else {
      if (sfxOn()) audio.wrong();
      setTimeout(() => say(w.word), 450);
    }
  };

  const misses = state.missed[w.id] || 0;
  // value before the current answer → keeps options/hints/key stable while feedback is on screen
  const missesBefore = answered && !answered.correct ? Math.max(0, misses - 1) : misses;
  const loopItem = inLoop ? state.queue.find((q) => q.wordId === w.id) : undefined;

  return (
    <div className="q-card" key={`${w.id}-${mode}-${state.phase}-${state.itemIdx}-${missesBefore}`}>
      {inLoop && (
        <div className="row-wrap mb-16">
          <span className="chip sage">
            <RotateCcw size={12} /> Vòng sửa sai
          </span>
          <span className="chip">
            Bước {mode === 'quiz' ? '1/2 · Trắc nghiệm' : '2/2 · Viết từ'}
          </span>
          <span className="tiny faint">
            Còn {state.queue.length} lượt trong hàng đợi
            {loopItem && !answered && loopItem.lap > 1 ? ` · lần thử thứ ${loopItem.lap}` : ''}
          </span>
        </div>
      )}
      {mode === 'quiz' ? (
        <QuizQ word={w} options={E.optionsFor(plan, w.id, inLoop ? missesBefore + 1 : 0, w, allWords)} answered={answered} onAnswer={submit} />
      ) : (
        <TypeQ word={w} answered={answered} onAnswer={submit} reveal={E.revealCount(w.word, missesBefore, inLoop)} />
      )}
      {answered && <Feedback word={w} correct={answered.correct} mode={mode} inLoop={inLoop} misses={misses} onNext={goNext} />}
    </div>
  );
}

function QuizQ({ word, options, answered, onAnswer }: { word: Word; options: string[]; answered: RunState['answered']; onAnswer: (s: string) => void }) {
  useEffect(() => {
    if (answered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= options.length) {
        e.preventDefault();
        onAnswer(options[n - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answered, options, onAnswer]);
  const norm = (s: string) => s.trim().toLowerCase();
  return (
    <div>
      <div className="q-label">Trắc nghiệm · chọn từ tiếng Anh đúng</div>
      <div className="q-prompt">
        {word.meaning} <span className="pos">({word.pos})</span>
      </div>
      {word.cloze && (
        <div className="cloze mt-16">
          <ClozeText text={word.cloze} />
        </div>
      )}
      <div className="options">
        {options.map((o, i) => {
          const isAns = norm(o) === norm(word.word);
          const chosen = answered && norm(answered.given) === norm(o);
          return (
            <button
              key={o + i}
              className={cx('option', answered && isAns && 'correct', answered && chosen && !isAns && 'wrong', answered && !isAns && !chosen && 'dim')}
              disabled={!!answered}
              onClick={() => onAnswer(o)}
            >
              <span className="key">{i + 1}</span>
              {o}
            </button>
          );
        })}
      </div>
      {!answered && (
        <p className="tiny faint mt-16 center">
          Mẹo: bấm phím <span className="kbd">1</span> <span className="kbd">2</span> <span className="kbd">3</span> <span className="kbd">4</span> để chọn nhanh
        </p>
      )}
    </div>
  );
}

function ClozeText({ text }: { text: string }) {
  const parts = text.split(BLANK_TOKEN);
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          {i < parts.length - 1 && <b>_______</b>}
        </span>
      ))}
    </>
  );
}

function TypeQ({ word, answered, onAnswer, reveal }: { word: Word; answered: RunState['answered']; onAnswer: (s: string) => void; reveal: number }) {
  const [val, setVal] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!answered) ref.current?.focus();
  }, [answered]);
  const hint = letterHint(word.word, reveal);
  const block = (e: React.SyntheticEvent) => {
    e.preventDefault();
    toast('✍️ Hãy tự gõ từng chữ để não nhớ từ lâu hơn nhé!');
  };
  const shown = answered ? answered.given : val;
  return (
    <div>
      <div className="q-label">Viết từ đầy đủ</div>
      <div className="q-prompt">
        {word.meaning} <span className="pos">({word.pos})</span>
      </div>
      <div className="cloze mt-16">{word.cloze ? <ClozeText text={word.cloze} /> : <span className="faint">(Chưa có câu ngữ cảnh cho từ này)</span>}</div>
      <div className="between mt-16" style={{ flexWrap: 'wrap' }}>
        <div className="row">
          <Lightbulb size={16} color="var(--ochre)" />
          <span className="letter-hint">{hint.pattern}</span>
        </div>
        <span className="chip ochre">{hint.letters} chữ cái</span>
      </div>
      <form
        className="mt-16"
        onSubmit={(e) => {
          e.preventDefault();
          if (answered || !val.trim()) return;
          onAnswer(val);
        }}
      >
        <input
          ref={ref}
          className={cx('type-input', answered && (answered.correct ? 'correct' : 'wrong'))}
          value={shown}
          onChange={(e) => setVal(e.target.value)}
          readOnly={!!answered}
          placeholder="Gõ từ tiếng Anh…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-gramm="false"
          data-lpignore="true"
          inputMode="text"
          aria-label="Ô nhập từ tiếng Anh"
          onPaste={block}
          onCopy={block}
          onCut={block}
          onDrop={block}
          onDragOver={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        />
        {!answered && (
          <div className="center mt-16">
            <button className="btn primary" type="submit" disabled={!val.trim()}>
              <PenLine size={16} /> Kiểm tra <span className="kbd" style={{ marginLeft: 4 }}>Enter</span>
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

function Feedback({ word, correct, mode, inLoop, misses, onNext }: { word: Word; correct: boolean; mode: Mode; inLoop: boolean; misses: number; onNext: () => void }) {
  const [msg] = useState(() => (correct ? pick(PRAISE) : misses >= 2 && inLoop ? 'Từ này hơi khó nhỉ — lần tới mình mở thêm chữ cái gợi ý cho bạn.' : pick(COMFORT)));
  return (
    <div className={cx('feedback', correct ? 'good' : 'bad')}>
      <div style={{ marginTop: 2 }}>{correct ? <Check size={22} /> : <Sparkles size={22} />}</div>
      <div className="grow">
        <div style={{ fontWeight: 700 }}>{msg}</div>
        <div className="row mt-8" style={{ flexWrap: 'wrap' }}>
          <span className="big">{word.word}</span>
          <span className="ipa">{word.ipa}</span>
          <SpeakButton text={word.word} />
          <span className="small">— {word.meaning}</span>
        </div>
        {!correct && word.example && <div className="small mt-8" style={{ fontStyle: 'italic' }}>“{word.example}”</div>}
        {!correct && inLoop && <div className="tiny mt-8">Từ này được đưa xuống cuối hàng đợi — bạn sẽ gặp lại ngay thôi.</div>}
        {!correct && !inLoop && mode !== 'match' && <div className="tiny mt-8">Từ này sẽ quay lại trong vòng sửa sai để bạn chinh phục.</div>}
      </div>
      <button className={cx('btn', correct ? 'sage' : 'dark')} onClick={onNext} autoFocus={!correct}>
        Tiếp tục <span className="kbd" style={{ marginLeft: 2 }}>↵</span>
      </button>
    </div>
  );
}

// ───────────────────────── Interlude before the Mastery Loop ─────────────────────────
function Interlude({ plan, state, words, onGo }: { plan: RunPlan; state: RunState; words: Map<string, Word>; onGo: () => void }) {
  const total = plan.wordIds.filter((id) => words.has(id)).length;
  const missed = state.firstMissed.map((id) => words.get(id)).filter((w): w is Word => !!w);
  const done = total - missed.length;
  const [review, setReview] = useState(false);
  return (
    <div className="q-card celebrate">
      <div className="celebrate-emoji">🌱</div>
      <h2>
        Bạn đã hoàn thành {done}/{total} từ!
      </h2>
      <p className="muted mt-8" style={{ fontSize: 17 }}>
        Cùng chinh phục nốt <b style={{ color: 'var(--accent)' }}>{missed.length} từ</b> chưa nhớ nhé!
      </p>
      <div className="row-wrap mt-24" style={{ justifyContent: 'center' }}>
        {missed.map((w) => (
          <span key={w.id} className="chip coral" style={{ height: 30, fontSize: 14, padding: '0 12px' }}>
            {w.word}
          </span>
        ))}
      </div>
      <p className="small muted mt-24" style={{ maxWidth: 480, margin: '24px auto 0' }}>
        Mỗi từ cần vượt qua <b>Trắc nghiệm</b> và <b>Viết từ</b>. Từ nào chưa đúng sẽ quay lại cuối hàng đợi — cứ thong thả, bạn chắc chắn làm được!
      </p>
      {review && (
        <div className="mt-24" style={{ textAlign: 'left' }}>
          <Flashcards words={missed} compact />
        </div>
      )}
      <div className="row-wrap mt-24" style={{ justifyContent: 'center' }}>
        {!review && (
          <button className="btn" onClick={() => setReview(true)}>
            <RotateCcw size={16} /> Xem lại nhanh {missed.length} từ
          </button>
        )}
        <button className="btn primary lg" onClick={onGo}>
          Bắt đầu vòng sửa sai <ArrowRight size={18} />
        </button>
      </div>
    </div>
  );
}

export function ExitHint() {
  return (
    <span className="tiny faint row">
      <X size={12} /> Bài làm được lưu tự động
    </span>
  );
}
