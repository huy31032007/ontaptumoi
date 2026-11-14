/**
 * Mastery-loop state machine — pure functions, no React.
 *
 *  warmup ──startScoring──► main (modes in teacher order) ──► interlude ──► loop (quiz → type per word) ──► done
 *                                    └──────────── no misses ────────────────────────────────────────────┘
 *
 * Every transition returns a NEW state object; the caller persists it (localStorage) after each step so a
 * refresh (F5) resumes exactly at the current question, including feedback that was on screen.
 */
import type { AssignmentResult, LoopItem, Mode, RunPlan, RunState, Word, WordLevel } from './types';
import { mulberry32, normalizeAnswer, normalizeMeaning, shuffle, unique } from './utils';

export const MATCH_PAGE_MAX = 6;
export const MATCH_MIN_PAIRS = 4;
export const MATCH_PAD_TO = 5;

export interface PlanInput {
  wordIds: string[];
  modes: Mode[];
  modeWordIds?: Partial<Record<Mode, string[]>>;
  /** every word in the database (for decoys & quiz fallbacks) */
  allWords: Word[];
  /** word ids the student owns (preferred decoy source) */
  poolIds: string[];
  levelOf: (wordId: string) => WordLevel;
  seed?: number;
}

function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Split n items into pages of ≤6; never leave a page with < 4 when avoidable. */
export function paginate<T>(items: T[]): T[][] {
  const n = items.length;
  if (n === 0) return [];
  if (n <= MATCH_PAGE_MAX + 1) return [items.slice()];
  const pages = Math.ceil(n / MATCH_PAGE_MAX);
  const base = Math.floor(n / pages);
  let extra = n % pages;
  const out: T[][] = [];
  let i = 0;
  for (let p = 0; p < pages; p++) {
    const size = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
    out.push(items.slice(i, i + size));
    i += size;
  }
  return out;
}

export function buildPlan(input: PlanInput): RunPlan {
  const rnd = mulberry32(input.seed ?? Date.now());
  const byId = new Map(input.allWords.map((w) => [w.id, w]));
  const wordIds = unique(input.wordIds).filter((id) => byId.has(id));
  const modes = unique(input.modes);

  const order: Partial<Record<Mode, string[]>> = {};
  for (const m of modes) {
    const subset = input.modeWordIds?.[m];
    const base = subset !== undefined ? wordIds.filter((id) => subset.includes(id)) : wordIds;
    order[m] = shuffle(base, rnd);
  }
  // only words actually asked somewhere are part of the run
  const asked = new Set(modes.flatMap((m) => order[m] || []));
  const finalIds = wordIds.filter((id) => asked.has(id));

  // ── Matching pages with decoys (Edge case 1)
  const matchPages: string[][] = [];
  const matchRight: string[][] = [];
  const decoys: string[] = [];
  if (order.match && order.match.length) {
    const pages = paginate(order.match);
    const usedMeanings = new Set(finalIds.map((id) => normalizeMeaning(byId.get(id)!.meaning)));
    const usedWords = new Set(finalIds.map((id) => normalizeAnswer(byId.get(id)!.word)));
    const targetUnits = new Set(finalIds.map((id) => byId.get(id)!.unitId).filter(Boolean));
    const pool = new Set(input.poolIds);
    const rank = (w: Word) => {
      // lower = better decoy: same unit & already learned → same unit → student's pool → anything
      const lvl = input.levelOf(w.id);
      let r = 0;
      if (!(w.unitId && targetUnits.has(w.unitId))) r += 4;
      if (!pool.has(w.id)) r += 8;
      if (lvl === 'new') r += 1;
      return r + rnd() * 0.5;
    };
    const candidates = input.allWords
      .filter((w) => !asked.has(w.id) && w.meaning.trim() && w.word.trim())
      .map((w) => ({ w, r: rank(w) }))
      .sort((a, b) => a.r - b.r)
      .map((x) => x.w);

    for (const page of pages) {
      const p = page.slice();
      if (p.length < MATCH_MIN_PAIRS) {
        for (const c of candidates) {
          if (p.length >= MATCH_PAD_TO) break;
          const mk = normalizeMeaning(c.meaning);
          const wk = normalizeAnswer(c.word);
          if (usedMeanings.has(mk) || usedWords.has(wk)) continue;
          usedMeanings.add(mk);
          usedWords.add(wk);
          p.push(c.id);
          decoys.push(c.id);
        }
      }
      const left = shuffle(p, rnd);
      matchPages.push(left);
      // right column: shuffled, avoid identical order to left when possible
      let right = shuffle(p, rnd);
      if (right.length > 1 && right.every((id, i) => id === left[i])) right = [...right.slice(1), right[0]];
      matchRight.push(right);
    }
  }

  // ── Quiz options for every word (needed by main quiz AND by the Mastery Loop)
  const quizOptions: Record<string, string[]> = {};
  for (const id of finalIds) {
    quizOptions[id] = buildQuizOptions(byId.get(id)!, input.allWords, rnd);
  }

  return { wordIds: finalIds, modes, order, matchPages, matchRight, decoys, quizOptions };
}

/** Target + 3 distractors of the same POS that are NOT synonyms (different meaning) of the target. */
export function buildQuizOptions(target: Word, allWords: Word[], rnd: () => number = Math.random): string[] {
  const answer = target.word.trim();
  const ansKey = normalizeAnswer(answer);
  const targetMeaning = normalizeMeaning(target.meaning);
  const meaningOf = new Map<string, string>();
  allWords.forEach((w) => meaningOf.set(normalizeAnswer(w.word), normalizeMeaning(w.meaning)));

  const seen = new Set([ansKey]);
  const out: string[] = [];
  const tryAdd = (s: string) => {
    const k = normalizeAnswer(s);
    if (!k || seen.has(k)) return;
    // reject synonyms we know about (same Vietnamese meaning) → avoids ambiguous questions
    const m = meaningOf.get(k);
    if (m && m === targetMeaning) return;
    seen.add(k);
    out.push(s.trim());
  };
  (target.distractors || []).forEach((d) => out.length < 3 && tryAdd(d));
  if (out.length < 3) {
    const samePos = shuffle(allWords.filter((w) => w.pos === target.pos && w.id !== target.id), rnd);
    for (const w of samePos) {
      if (out.length >= 3) break;
      tryAdd(w.word);
    }
  }
  if (out.length < 3) {
    for (const w of shuffle(allWords, rnd)) {
      if (out.length >= 3) break;
      tryAdd(w.word);
    }
  }
  const fill = ['information', 'beautiful', 'quickly', 'important'];
  for (const f of fill) if (out.length < 3) tryAdd(f);
  return shuffle([answer, ...out.slice(0, 3)], rnd);
}

/** Re-order options per loop lap so position can't be memorised. */
export function optionsFor(plan: RunPlan, wordId: string, lap = 0, live?: Word, allWords?: Word[]): string[] {
  let base = plan.quizOptions[wordId] || [];
  // teacher edited the spelling mid-run → frozen options no longer contain the answer: rebuild them
  if (live && !base.some((o) => normalizeAnswer(o) === normalizeAnswer(live.word))) {
    base = buildQuizOptions(live, allWords || [live], mulberry32(hashStr(wordId)));
  }
  if (!lap) return base;
  return shuffle(base, mulberry32(hashStr(wordId) + lap * 7919));
}

export function initState(now: number, warmupSeconds = 60): RunState {
  return {
    v: 1,
    phase: 'warmup',
    warmupStartedAt: now,
    warmupSeconds,
    modeIdx: 0,
    itemIdx: 0,
    matchPage: 0,
    matchDone: [],
    answered: null,
    missed: {},
    firstMissed: [],
    queue: [],
    retryCount: 0,
    loopCleared: [],
    streak: 0,
    bestStreak: 0,
    startedAt: 0,
    lastActiveAt: now,
    activeMs: 0,
  };
}

function touch(s: RunState, now: number): RunState {
  const gap = Math.max(0, now - s.lastActiveAt);
  return { ...s, activeMs: s.activeMs + Math.min(gap, 60_000), lastActiveAt: now };
}

function modeItems(plan: RunPlan, mode: Mode): number {
  if (mode === 'match') return plan.matchPages.length;
  return plan.order[mode]?.length || 0;
}

/** First mode index ≥ from that has items, or -1. */
function nextModeIdx(plan: RunPlan, from: number): number {
  for (let i = from; i < plan.modes.length; i++) if (modeItems(plan, plan.modes[i]) > 0) return i;
  return -1;
}

function endMain(s: RunState): RunState {
  if (s.firstMissed.length === 0) return { ...s, phase: 'done', answered: null, finishedAt: s.lastActiveAt };
  const queue: LoopItem[] = s.firstMissed.map((wordId) => ({ wordId, lap: 1, stage: 'quiz' }));
  return { ...s, phase: 'interlude', queue, answered: null };
}

export function startScoring(s: RunState, plan: RunPlan, now: number): RunState {
  const idx = nextModeIdx(plan, 0);
  const base: RunState = { ...s, startedAt: now, lastActiveAt: now, activeMs: 0, answered: null, itemIdx: 0, matchPage: 0, matchDone: [] };
  if (idx === -1) return { ...base, phase: 'done', finishedAt: now };
  return { ...base, phase: 'main', modeIdx: idx };
}

export function extendWarmup(s: RunState, seconds: number): RunState {
  return { ...s, warmupSeconds: s.warmupSeconds + seconds };
}

export function startLoop(s: RunState, now: number): RunState {
  return { ...touch(s, now), phase: 'loop', retryCount: Math.max(1, s.retryCount) };
}

export function currentMode(plan: RunPlan, s: RunState): Mode | null {
  // while feedback is on screen the answered question stays current (even if the loop queue just emptied)
  if (s.answered) return s.answered.mode;
  if (s.phase === 'main') return plan.modes[s.modeIdx] ?? null;
  if (s.phase === 'loop') return s.queue[0]?.stage ?? null;
  return null;
}

/** Word currently being asked in quiz/type (main or loop). */
export function currentWordId(plan: RunPlan, s: RunState): string | null {
  if (s.answered) return s.answered.wordId;
  if (s.phase === 'main') {
    const m = plan.modes[s.modeIdx];
    if (m === 'match') return null;
    return plan.order[m]?.[s.itemIdx] ?? null;
  }
  if (s.phase === 'loop') return s.queue[0]?.wordId ?? null;
  return null;
}

function recordMiss(s: RunState, wordId: string, inMain: boolean): RunState {
  const missed = { ...s.missed, [wordId]: (s.missed[wordId] || 0) + 1 };
  const firstMissed = inMain && !s.firstMissed.includes(wordId) ? [...s.firstMissed, wordId] : s.firstMissed;
  return { ...s, missed, firstMissed, streak: 0 };
}

function recordHit(s: RunState): RunState {
  const streak = s.streak + 1;
  return { ...s, streak, bestStreak: Math.max(s.bestStreak, streak) };
}

/** Answer a quiz or typing question. Returns the new state (with `answered` set for feedback). */
export function answer(plan: RunPlan, s0: RunState, words: Map<string, Word>, given: string, now: number): RunState {
  if (s0.answered) return s0; // already answered — ignore double submits
  const mode = currentMode(plan, s0);
  const wordId = currentWordId(plan, s0);
  if (!mode || mode === 'match' || !wordId) return s0;
  const w = words.get(wordId);
  if (!w) return s0;
  const correct = normalizeAnswer(given) === normalizeAnswer(w.word);
  let s = touch(s0, now);
  s = correct ? recordHit(s) : recordMiss(s, wordId, s.phase === 'main');
  s = { ...s, answered: { wordId, mode, correct, given } };

  if (s.phase === 'loop') {
    const [head, ...rest] = s.queue;
    if (correct) {
      if (head.stage === 'quiz') s = { ...s, queue: [{ ...head, stage: 'type' }, ...rest] };
      else s = { ...s, queue: rest, loopCleared: [...s.loopCleared, head.wordId] };
    } else {
      const lap = head.lap + 1;
      s = { ...s, queue: [...rest, { wordId: head.wordId, lap, stage: 'quiz' }], retryCount: Math.max(s.retryCount, lap) };
    }
  }
  return s;
}

/** Move past the feedback screen. */
export function next(plan: RunPlan, s0: RunState, now: number): RunState {
  let s = touch({ ...s0, answered: null }, now);
  if (s.phase === 'main') {
    const mode = plan.modes[s.modeIdx];
    if (mode !== 'match') {
      const nextIdx = s.itemIdx + 1;
      if (nextIdx < (plan.order[mode]?.length || 0)) return { ...s, itemIdx: nextIdx };
      return advanceMode(plan, s);
    }
    return s;
  }
  if (s.phase === 'loop' && s.queue.length === 0) {
    return { ...s, phase: 'done', finishedAt: now };
  }
  return s;
}

function advanceMode(plan: RunPlan, s: RunState): RunState {
  const idx = nextModeIdx(plan, s.modeIdx + 1);
  if (idx === -1) return endMain(s);
  return { ...s, modeIdx: idx, itemIdx: 0, matchPage: 0, matchDone: [] };
}

export interface MatchOutcome {
  state: RunState;
  correct: boolean;
}

/** Try to pair left (english) word id with right (meaning) card id. */
export function matchAttempt(
  plan: RunPlan,
  s0: RunState,
  words: Map<string, Word>,
  leftId: string,
  rightId: string,
  now: number,
): MatchOutcome {
  if (s0.phase !== 'main' || plan.modes[s0.modeIdx] !== 'match') return { state: s0, correct: false };
  const L = words.get(leftId);
  const R = words.get(rightId);
  if (!L || !R) return { state: s0, correct: false };
  if (s0.matchDone.includes('L:' + leftId) || s0.matchDone.includes('R:' + rightId)) return { state: s0, correct: false };
  const correct = leftId === rightId || normalizeMeaning(L.meaning) === normalizeMeaning(R.meaning);
  let s = touch(s0, now);
  if (!correct) {
    const isTarget = (id: string) => plan.wordIds.includes(id) && !plan.decoys.includes(id);
    const blame = isTarget(leftId) ? leftId : null; // only the English word the student actually attempted
    s = blame ? recordMiss(s, blame, true) : { ...s, streak: 0 };
    return { state: s, correct: false };
  }
  s = recordHit(s);
  const matchDone = [...s.matchDone, 'L:' + leftId, 'R:' + rightId];
  s = { ...s, matchDone };
  return { state: s, correct: true };
}

/** Whether every pair on the current matching page is done. */
export function matchPageComplete(plan: RunPlan, s: RunState, exists: (id: string) => boolean = () => true): boolean {
  const page = (plan.matchPages[s.matchPage] || []).filter(exists);
  return page.every((id) => s.matchDone.includes('L:' + id));
}

/** A word was deleted mid-run: drop it so the run can never get stuck. */
export function skipMissing(plan: RunPlan, s0: RunState, wordId: string, now: number): RunState {
  const s = { ...s0, answered: null };
  if (s.phase === 'main') return next(plan, { ...s, answered: { wordId, mode: plan.modes[s.modeIdx], correct: true, given: '' } }, now);
  if (s.phase === 'loop') {
    const queue = s.queue.filter((q) => q.wordId !== wordId);
    const loopCleared = s.loopCleared.includes(wordId) ? s.loopCleared : [...s.loopCleared, wordId];
    if (queue.length === 0) return { ...s, queue, loopCleared, phase: 'done', finishedAt: now };
    return { ...s, queue, loopCleared };
  }
  return s;
}

export function matchNextPage(plan: RunPlan, s0: RunState, now: number): RunState {
  const s = touch(s0, now);
  if (s.matchPage + 1 < plan.matchPages.length) return { ...s, matchPage: s.matchPage + 1, matchDone: [] };
  return advanceMode(plan, s);
}

export interface ProgressInfo {
  done: number;
  total: number;
  pct: number;
  label: string;
}

export function progress(plan: RunPlan, s: RunState): ProgressInfo {
  if (s.phase === 'loop' || s.phase === 'interlude') {
    const total = s.firstMissed.length;
    const done = s.loopCleared.length;
    return { done, total, pct: total ? done / total : 1, label: `Đã chinh phục ${done}/${total} từ` };
  }
  if (s.phase === 'done') return { done: 1, total: 1, pct: 1, label: 'Hoàn thành' };
  if (s.phase === 'warmup') return { done: 0, total: 1, pct: 0, label: 'Khởi động' };
  let total = 0;
  let done = 0;
  plan.modes.forEach((m, i) => {
    const n = m === 'match' ? plan.matchPages.reduce((a, p) => a + p.length, 0) : plan.order[m]?.length || 0;
    total += n;
    if (i < s.modeIdx) done += n;
    else if (i === s.modeIdx) {
      if (m === 'match') {
        done += plan.matchPages.slice(0, s.matchPage).reduce((a, p) => a + p.length, 0);
        done += s.matchDone.filter((x) => x.startsWith('L:')).length;
      } else done += s.itemIdx + (s.answered ? 1 : 0);
    }
  });
  return { done, total, pct: total ? done / total : 0, label: `${done}/${total}` };
}

export function finalize(plan: RunPlan, s: RunState, exists: (id: string) => boolean = () => true): AssignmentResult {
  const ids = plan.wordIds.filter(exists);
  const total = ids.length;
  const firstMissed = s.firstMissed.filter((id) => ids.includes(id));
  const wrongCounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.missed)) if (ids.includes(k) && v > 0) wrongCounts[k] = v;
  return {
    totalWords: total,
    firstTryCorrect: total - firstMissed.length,
    wrongCounts,
    firstMissed,
    retryCount: firstMissed.length ? s.retryCount : 0,
    activeMs: s.activeMs,
  };
}

/** Number of hint letters to reveal in typing (progressive scaffolding after repeated misses). */
export function revealCount(word: string, misses: number, inLoop: boolean): number {
  const letters = word.replace(/[^a-zA-Z]/g, '').length;
  if (!inLoop) return 1;
  const extra = Math.max(0, misses - 1);
  return Math.min(1 + extra, Math.max(1, letters - 2));
}
