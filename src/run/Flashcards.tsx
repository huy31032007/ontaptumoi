import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCw } from 'lucide-react';
import type { Word } from '../lib/types';
import { getDB } from '../lib/store';
import { audio, speak } from '../lib/audio';
import { SpeakButton } from '../components/ui';
import { cx } from '../lib/utils';

/** Paper flashcards: front = word/IPA/POS, back = meaning + example. Auto-pronounces each card. */
export function Flashcards({ words, autoSpeak = true, compact }: { words: Word[]; autoSpeak?: boolean; compact?: boolean }) {
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
  const w = words[Math.min(idx, words.length - 1)];

  useEffect(() => {
    if (!w) return;
    const s = getDB().settings;
    if (autoSpeak && s.autoSpeak) {
      const t = setTimeout(() => speak(w.word, s.voice), 250);
      return () => clearTimeout(t);
    }
  }, [w, autoSpeak]);

  const go = useCallback(
    (d: number) => {
      if (!words.length) return;
      setFlipped(false);
      setIdx((i) => {
        const n = (i + d + words.length) % words.length;
        setSeen((s) => new Set(s).add(n));
        return n;
      });
      if (getDB().settings.sfx) audio.flip();
    },
    [words.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') {
        e.preventDefault();
        setFlipped((f) => !f);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  if (!w) return null;
  return (
    <div className="stack">
      <div className="flash-stage">
        <div
          className={cx('flashcard', flipped && 'flipped')}
          style={compact ? { height: 260 } : undefined}
          onClick={() => setFlipped((f) => !f)}
          role="button"
          aria-label="Lật thẻ"
          tabIndex={0}
        >
          <div className="flash-face">
            <div className="tiny faint" style={{ position: 'absolute', top: 16, right: 20 }}>
              {idx + 1}/{words.length}
            </div>
            <div className="pos mb-8">{w.pos}.</div>
            <div className="flash-word">{w.word}</div>
            <div className="row mt-8" style={{ justifyContent: 'center' }}>
              <span className="ipa">{w.ipa}</span>
              <SpeakButton text={w.word} />
            </div>
            <div className="tiny faint mt-24 row" style={{ justifyContent: 'center' }}>
              <RotateCw size={13} /> Chạm để lật thẻ
            </div>
          </div>
          <div className="flash-face flash-back">
            <div className="tiny faint mb-8">
              {w.word} · <span className="pos">{w.pos}.</span>
            </div>
            <div className="flash-meaning">{w.meaning}</div>
            {w.example && (
              <p className="serif mt-16" style={{ fontSize: 18, fontStyle: 'italic', color: 'var(--ink-2)', maxWidth: 520 }}>
                “{w.example}”
              </p>
            )}
          </div>
        </div>
      </div>
      <div className="between">
        <button className="btn icon" onClick={() => go(-1)} aria-label="Thẻ trước">
          <ChevronLeft size={18} />
        </button>
        <div className="flash-dots">
          {words.slice(0, 30).map((_, i) => (
            <i key={i} className={cx(i === idx ? 'on' : seen.has(i) && 'seen')} />
          ))}
        </div>
        <button className="btn icon" onClick={() => go(1)} aria-label="Thẻ sau">
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}
