import { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { ArrowLeft, Clock, Flame, RotateCcw, Target, Trophy } from 'lucide-react';
import type { AssignmentResult, Word } from '../lib/types';
import { getDB } from '../lib/store';
import { audio } from '../lib/audio';
import { Ring } from '../components/ui';
import { fmtDuration } from '../lib/utils';

export function fireConfetti() {
  const colors = ['#D97736', '#3B7A57', '#D4882A', '#E9B48C', '#FFFDF9'];
  const end = Date.now() + 1400;
  const burst = () => {
    confetti({ particleCount: 5, angle: 60, spread: 60, origin: { x: 0, y: 0.75 }, colors, disableForReducedMotion: true });
    confetti({ particleCount: 5, angle: 120, spread: 60, origin: { x: 1, y: 0.75 }, colors, disableForReducedMotion: true });
    if (Date.now() < end) requestAnimationFrame(burst);
  };
  confetti({ particleCount: 120, spread: 90, startVelocity: 42, origin: { y: 0.6 }, colors, disableForReducedMotion: true });
  burst();
}

export function DoneScreen({
  result,
  words,
  bestStreak,
  scored,
  onBack,
  onAgain,
  celebrate = true,
}: {
  result: AssignmentResult;
  words: Map<string, Word>;
  bestStreak?: number;
  scored: boolean;
  onBack: () => void;
  onAgain?: () => void;
  celebrate?: boolean;
}) {
  const empty = result.totalWords === 0;
  useEffect(() => {
    if (!celebrate || empty) return;
    fireConfetti();
    if (getDB().settings.sfx) audio.victory();
  }, [celebrate, empty]);
  if (empty) {
    return (
      <div className="run">
        <div className="q-card celebrate">
          <div className="celebrate-emoji">📭</div>
          <h2>Bài tập đã được đóng</h2>
          <p className="muted mt-8">Giáo viên đã gỡ các từ của bài này nên không còn câu hỏi nào. Bạn không bị trừ điểm đâu nhé!</p>
          <button className="btn mt-24" onClick={onBack}>
            <ArrowLeft size={16} /> Về trang chính
          </button>
        </div>
      </div>
    );
  }
  const pct = result.totalWords ? result.firstTryCorrect / result.totalWords : 1;
  const wrong = Object.entries(result.wrongCounts).sort((a, b) => b[1] - a[1]);
  const headline =
    pct === 1 ? 'Hoàn hảo! Đúng hết ngay từ lần đầu 🌟' : pct >= 0.8 ? 'Xuất sắc! Bạn đã chinh phục 100% bài học' : 'Tuyệt vời! Bạn đã kiên trì đến 100%';
  return (
    <div className="run">
      <div className="q-card celebrate">
        <div className="celebrate-emoji">🏆</div>
        <h2>{headline}</h2>
        <p className="muted mt-8">
          {scored ? 'Kết quả đã được gửi về cho giáo viên.' : 'Đây là phiên luyện tập tự do — không tính điểm.'}
        </p>
        <div className="mt-24">
          <Ring pct={pct}>{Math.round(pct * 100)}%</Ring>
          <div className="small muted mt-8">đúng ngay lần đầu</div>
        </div>
        <div className="grid grid-4 mt-24" style={{ textAlign: 'left' }}>
          <div className="card tight flat">
            <Target size={18} color="var(--sage)" />
            <div className="stat-value mt-8">
              {result.firstTryCorrect}/{result.totalWords}
            </div>
            <div className="stat-label">Từ đúng ngay</div>
          </div>
          <div className="card tight flat">
            <RotateCcw size={18} color="var(--ochre)" />
            <div className="stat-value mt-8">{result.retryCount}</div>
            <div className="stat-label">Vòng sửa sai</div>
          </div>
          <div className="card tight flat">
            <Clock size={18} color="var(--blue)" />
            <div className="stat-value mt-8" style={{ fontSize: 22 }}>
              {fmtDuration(result.activeMs)}
            </div>
            <div className="stat-label">Thời gian tập trung</div>
          </div>
          <div className="card tight flat">
            <Flame size={18} color="var(--accent)" />
            <div className="stat-value mt-8">{bestStreak ?? '—'}</div>
            <div className="stat-label">Chuỗi đúng dài nhất</div>
          </div>
        </div>
        {wrong.length > 0 && (
          <div className="mt-24" style={{ textAlign: 'left' }}>
            <div className="small" style={{ fontWeight: 650 }}>
              <Trophy size={14} style={{ verticalAlign: -2 }} /> Những từ bạn đã chinh phục sau khi sửa sai:
            </div>
            <div className="row-wrap mt-8">
              {wrong.map(([id, n]) => (
                <span key={id} className="chip ochre" style={{ height: 28, fontSize: 13 }}>
                  {words.get(id)?.word || '(đã xóa)'} · {n} lần
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="row-wrap mt-32" style={{ justifyContent: 'center' }}>
          <button className="btn" onClick={onBack}>
            <ArrowLeft size={16} /> Về trang chính
          </button>
          {onAgain && (
            <button className="btn primary" onClick={onAgain}>
              <RotateCcw size={16} /> Luyện thêm lần nữa
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
