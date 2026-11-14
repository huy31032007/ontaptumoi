import type { Word, WordStat } from './types';
import { shuffle } from './utils';

export type SelectFilter = 'smart' | 'random' | 'manual';

/** Priority: hay sai (most wrong first) → chưa học → đã thuộc (least recently practised first). */
export function smartOrder(pool: Word[], stats: Record<string, WordStat>): Word[] {
  const rank = (w: Word) => {
    const s = stats[w.id];
    if (!s || s.level === 'new') return 1;
    if (s.level === 'learning') return 0;
    return 2;
  };
  return shuffle(pool).sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const sa = stats[a.id];
    const sb = stats[b.id];
    if (rank(a) === 0) return (sb?.wrongTotal || 0) - (sa?.wrongTotal || 0);
    if (rank(a) === 2) return (sa?.lastAt || 0) - (sb?.lastAt || 0);
    return 0;
  });
}

/** Random, spread evenly across units (round-robin). */
export function randomSpread(pool: Word[]): Word[] {
  const groups = new Map<string, Word[]>();
  for (const w of shuffle(pool)) {
    const k = w.unitId || 'personal';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(w);
  }
  const lists = shuffle(Array.from(groups.values()));
  const out: Word[] = [];
  let added = true;
  for (let i = 0; added; i++) {
    added = false;
    for (const l of lists) {
      if (i < l.length) {
        out.push(l[i]);
        added = true;
      }
    }
  }
  return out;
}

export function selectWords(pool: Word[], stats: Record<string, WordStat>, count: number, filter: SelectFilter, manualIds: string[] = []): Word[] {
  if (filter === 'manual') {
    const set = new Set(manualIds);
    return pool.filter((w) => set.has(w.id));
  }
  const ordered = filter === 'smart' ? smartOrder(pool, stats) : randomSpread(pool);
  return ordered.slice(0, Math.max(0, Math.min(count, ordered.length)));
}
