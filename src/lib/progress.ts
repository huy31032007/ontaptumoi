import type { AssignmentResult, WordStat } from './types';

// ───────────────────────── Progress (3-level mastery) ─────────────────────────

/** Pure: apply a completed run result to a student's word stats (draft-safe). */
export function applyResultToStats(
  stats: Record<string, WordStat>,
  wordIds: string[],
  result: AssignmentResult,
  at: number,
) {
  const missed = new Set(result.firstMissed);
  for (const id of wordIds) {
    const prev: WordStat = stats[id] || { level: 'new', wrongTotal: 0, assignmentsDone: 0, lastAt: 0 };
    const wrong = result.wrongCounts[id] || 0;
    stats[id] = {
      level: missed.has(id) ? 'learning' : 'mastered',
      wrongTotal: prev.wrongTotal + wrong,
      assignmentsDone: prev.assignmentsDone + 1,
      lastAt: at,
    };
  }
}

