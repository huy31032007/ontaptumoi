import type { Assignment, Mode, Student, Unit, Word, WordStat, Settings } from './types';
import type { Draft } from 'immer';
import { getDB, update, studentWordPool, levelOf, applyResultToStats, type DB } from './store';
import { buildPlan, finalize, initState } from './engine';
import { localDate, makeCloze, shuffle, slugify, uid } from './utils';
import { STUDENT_COLORS } from './seed';

// ───────────────────────── Units & words ─────────────────────────

/** Remove deleted words from open assignments; drop assignments (and their runs) that become empty. */
function pruneAssignments(d: Draft<DB>, removed: Set<string>) {
  d.assignments.forEach((a) => {
    if (a.status === 'completed') return;
    // only touch assignments that actually contain a removed word (keeps every other row unchanged → not re-synced)
    if (a.wordIds.some((w) => removed.has(w))) a.wordIds = a.wordIds.filter((w) => !removed.has(w));
    for (const m of Object.keys(a.modeWordIds) as Mode[]) {
      const sub = a.modeWordIds[m];
      if (sub && sub.some((w) => removed.has(w))) a.modeWordIds[m] = sub.filter((w) => !removed.has(w));
    }
  });
  const gone = d.assignments.filter((a) => a.status !== 'completed' && a.wordIds.length === 0).map((a) => a.id);
  gone.forEach((id) => delete d.runs[id]);
  d.assignments = d.assignments.filter((a) => !gone.includes(a.id));
}

export function addUnit(u: Omit<Unit, 'id' | 'createdAt' | 'grammar'> & { grammar?: string }): string {
  const id = uid('u');
  update((d) => {
    d.units.push({ id, createdAt: Date.now(), grammar: '', ...u });
  });
  return id;
}

export function updateUnit(id: string, patch: Partial<Unit>) {
  update((d) => {
    const u = d.units.find((x) => x.id === id);
    if (u) Object.assign(u, patch);
  });
}

export function deleteUnit(id: string) {
  update((d) => {
    const wordIds = new Set(d.words.filter((w) => w.unitId === id).map((w) => w.id));
    d.units = d.units.filter((u) => u.id !== id);
    d.words = d.words.filter((w) => !wordIds.has(w.id));
    d.students.forEach((s) => (s.unitIds = s.unitIds.filter((x) => x !== id)));
    pruneAssignments(d, wordIds);
  });
}

export function addWords(words: Word[]) {
  update((d) => {
    d.words.push(...words);
  });
}

export function updateWord(id: string, patch: Partial<Word>) {
  update((d) => {
    const w = d.words.find((x) => x.id === id);
    if (!w) return;
    const changed = (patch.example !== undefined && patch.example !== w.example) || (patch.word !== undefined && patch.word !== w.word);
    Object.assign(w, patch);
    if (changed && patch.cloze === undefined) {
      const c = makeCloze(w.example, w.word);
      if (c) w.cloze = c;
    }
  });
}

export function deleteWord(id: string) {
  update((d) => {
    d.words = d.words.filter((w) => w.id !== id);
    pruneAssignments(d, new Set([id]));
  });
}

// ───────────────────────── Students ─────────────────────────

function uniqueSlug(d: DB, base: string, exceptId?: string) {
  let slug = slugify(base);
  let n = 2;
  const taken = (s: string) => d.students.some((st) => st.slug === s && st.id !== exceptId);
  const root = slug;
  while (taken(slug)) slug = `${root}-${n++}`;
  return slug;
}

export interface NewStudentOptions {
  teacherId: string | null;
  joinedVia?: Student['joinedVia'];
  /** units to attach (defaults to every unit of the grade visible to that teacher) */
  unitIds?: string[];
  /** add a random tail to the link (/s/an-k3f9) so private links can't be guessed from names */
  randomSuffix?: boolean;
}

export function createStudent(name: string, grade: number, opts: NewStudentOptions): Student {
  const d0 = getDB();
  const base = opts.randomSuffix ? `${name}-${Math.random().toString(36).slice(2, 6)}` : name;
  const st: Student = {
    id: uid('st'),
    slug: uniqueSlug(d0, base),
    name: name.trim(),
    grade,
    unitIds:
      opts.unitIds ?? d0.units.filter((u) => u.grade === grade && (!u.teacherId || u.teacherId === opts.teacherId)).map((u) => u.id),
    color: STUDENT_COLORS[d0.students.filter((x) => x.teacherId === opts.teacherId).length % STUDENT_COLORS.length],
    createdAt: Date.now(),
    streakDays: 0,
    lastStudyDate: null,
    teacherId: opts.teacherId,
    joinedVia: opts.joinedVia ?? 'teacher',
  };
  update((d) => {
    d.students.push(st);
    d.stats[st.id] = {};
  });
  return st;
}

export function updateStudent(id: string, patch: Partial<Pick<Student, 'name' | 'grade' | 'slug' | 'unitIds'>>) {
  update((d) => {
    const s = d.students.find((x) => x.id === id);
    if (!s) return;
    if (patch.slug !== undefined) patch.slug = uniqueSlug(d as DB, patch.slug || s.name, id);
    Object.assign(s, patch);
  });
}

export function deleteStudent(id: string) {
  update((d) => {
    const asIds = new Set(d.assignments.filter((a) => a.studentId === id).map((a) => a.id));
    d.students = d.students.filter((s) => s.id !== id);
    d.assignments = d.assignments.filter((a) => a.studentId !== id);
    d.words = d.words.filter((w) => w.ownerStudentId !== id);
    delete d.stats[id];
    Object.keys(d.runs).forEach((k) => {
      if (asIds.has(k) || k.startsWith(`practice:${id}:`)) delete d.runs[k];
    });
  });
}

// ───────────────────────── Assignments ─────────────────────────

export interface NewAssignment {
  studentId: string;
  title: string;
  kind: Assignment['kind'];
  sourceLabel: string;
  wordIds: string[];
  modes: Mode[];
  modeWordIds?: Partial<Record<Mode, string[]>>;
  unitIds?: string[];
  filterStrategy?: Assignment['filterStrategy'];
}

export function createAssignment(a: NewAssignment): string {
  const id = uid('as');
  update((d) => {
    d.assignments.push({
      id,
      studentId: a.studentId,
      teacherId: d.students.find((x) => x.id === a.studentId)?.teacherId ?? null,
      title: a.title.trim() || 'Bài tập mới',
      kind: a.kind,
      sourceLabel: a.sourceLabel,
      wordIds: a.wordIds,
      modes: a.modes,
      modeWordIds: a.modeWordIds || {},
      unitIds: a.unitIds || [],
      filterStrategy: a.filterStrategy || (a.kind === 'weak' ? 'weak' : 'smart'),
      status: 'pending',
      createdAt: Date.now(),
    });
  });
  return id;
}

export function deleteAssignment(id: string) {
  update((d) => {
    d.assignments = d.assignments.filter((a) => a.id !== id);
    delete d.runs[id];
  });
}

function makeRun(d: DB, student: Student, wordIds: string[], modes: Mode[], modeWordIds?: Partial<Record<Mode, string[]>>) {
  const pool = studentWordPool(d, student).map((w) => w.id);
  const plan = buildPlan({
    wordIds,
    modes,
    modeWordIds,
    allWords: d.words,
    poolIds: pool,
    levelOf: (wid) => levelOf(d, student.id, wid),
    seed: Date.now(),
  });
  return { plan, state: initState(Date.now()) };
}

export function acceptAssignment(id: string) {
  const d0 = getDB();
  const a = d0.assignments.find((x) => x.id === id);
  const st = a && d0.students.find((s) => s.id === a.studentId);
  if (!a || !st || a.status !== 'pending') return;
  const run = makeRun(d0, st, a.wordIds, a.modes, a.modeWordIds);
  update((d) => {
    const aa = d.assignments.find((x) => x.id === id)!;
    aa.status = 'in_progress';
    aa.acceptedAt = Date.now();
    d.runs[id] = run;
  });
}

export function saveRunState(key: string, state: import('./types').RunState) {
  update((d) => {
    if (d.runs[key]) d.runs[key].state = state;
  });
}

export function markScoringStarted(id: string) {
  update((d) => {
    const a = d.assignments.find((x) => x.id === id);
    if (a && !a.startedAt) a.startedAt = Date.now();
  });
}

export function completeAssignment(id: string) {
  const d0 = getDB();
  const a = d0.assignments.find((x) => x.id === id);
  const run = d0.runs[id];
  if (!a || !run || a.status === 'completed') return;
  const alive = new Set(d0.words.map((w) => w.id));
  const result = finalize(run.plan, run.state, (wid) => alive.has(wid));
  const now = Date.now();
  update((d) => {
    const aa = d.assignments.find((x) => x.id === id)!;
    aa.status = 'completed';
    aa.completedAt = now;
    aa.startedAt = aa.startedAt || run.state.startedAt || now;
    aa.result = result;
    d.stats[aa.studentId] = d.stats[aa.studentId] || {};
    applyResultToStats(d.stats[aa.studentId] as Record<string, WordStat>, run.plan.wordIds.filter((wid) => alive.has(wid)), result, now);
    // daily streak: completing ≥1 assignment per day keeps the flame alive
    const st = d.students.find((x) => x.id === aa.studentId);
    if (st) {
      const today = localDate(now);
      const yesterday = localDate(now - 86400000);
      if (st.lastStudyDate !== today) st.streakDays = st.lastStudyDate === yesterday ? (st.streakDays || 0) + 1 : 1;
      st.lastStudyDate = today;
    }
    delete d.runs[id];
  });
}

/** Restart a broken/empty run (e.g. teacher deleted words mid-way). */
export function rebuildRun(id: string) {
  const d0 = getDB();
  const a = d0.assignments.find((x) => x.id === id);
  const st = a && d0.students.find((s) => s.id === a.studentId);
  if (!a || !st) return;
  const run = makeRun(d0, st, a.wordIds, a.modes, a.modeWordIds);
  update((d) => {
    d.runs[id] = run;
  });
}

// ───────────────────────── Practice (free self-study, not scored) ─────────────────────────

export function practiceKey(studentId: string, scope: string) {
  return `practice:${studentId}:${scope}`;
}

export function startPractice(studentId: string, scope: string, wordIds: string[], modes: Mode[]) {
  const d0 = getDB();
  const st = d0.students.find((s) => s.id === studentId);
  if (!st) return;
  const run = makeRun(d0, st, shuffle(wordIds), modes);
  update((d) => {
    d.runs[practiceKey(studentId, scope)] = run;
  });
}

export function endPractice(key: string) {
  update((d) => {
    delete d.runs[key];
  });
}

// ───────────────────────── Settings ─────────────────────────

export function updateSettings(patch: Partial<Settings>) {
  update((d) => {
    Object.assign(d.settings, patch);
  });
}

export function markSeen(id: string) {
  update((d) => {
    const a = d.assignments.find((x) => x.id === id);
    if (a) a.seenByStudent = true;
  });
}
