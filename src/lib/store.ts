import { useSyncExternalStore } from 'react';
import { produce, type Draft } from 'immer';
import type {
  ActivityEvent,
  Assignment,
  RunPlan,
  RunState,
  Settings,
  Student,
  Teacher,
  Unit,
  Word,
  WordStat,
} from './types';
import { buildSeed, DEMO_TEACHER, LEGACY_DEMO_TEACHER_ID } from './seed';
import { supabaseConfigured, supabaseProjectRef } from './supabase';

export interface StoredRun {
  plan: RunPlan;
  state: RunState;
}

export interface DB {
  version: 1;
  units: Unit[];
  words: Word[];
  students: Student[];
  /** Local Demo: every teacher account on this device. Cloud: only the signed-in teacher (accounts live in Supabase). */
  teachers: Teacher[];
  assignments: Assignment[];
  stats: Record<string, Record<string, WordStat>>;
  /** assignment runs (synced to assignments.session_state) + practice runs (local only, key "practice:…") */
  runs: Record<string, StoredRun>;
  settings: Settings;
}

/** Local Demo and each Supabase project get their own cache so data never mixes. */
export const STORAGE_KEY = supabaseConfigured ? `inkwell.cloud.v1:${supabaseProjectRef}` : 'inkwell.db.v1';
const KEY = STORAGE_KEY;

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  model: 'claude-opus-5-5',
  voice: 'en-US',
  autoSpeak: true,
  sfx: true,
  ambient: { on: false, volume: 0.15, mode: 'piano' },
};

export function emptyDB(settings: Settings = DEFAULT_SETTINGS): DB {
  return { version: 1, units: [], words: [], students: [], teachers: [], assignments: [], stats: {}, runs: {}, settings };
}

function safeParse(raw: string | null): DB | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as DB & { activity?: unknown };
    if (!d || d.version !== 1 || !Array.isArray(d.units)) return null;
    // defensive defaults for forward-compat
    d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}), ambient: { ...DEFAULT_SETTINGS.ambient, ...(d.settings?.ambient || {}) } };
    d.runs = d.runs || {};
    d.stats = d.stats || {};
    d.words = d.words || [];
    d.students = (d.students || []).map((st) => ({ ...st, streakDays: st.streakDays ?? 0, lastStudyDate: st.lastStudyDate ?? null }));
    d.assignments = d.assignments || [];
    d.teachers = d.teachers || [];
    // v0.5 → v0.6: the demo teacher's id became the Supabase Auth UUID
    const mapId = (id: string | null | undefined) => (id === LEGACY_DEMO_TEACHER_ID ? DEMO_TEACHER.id : id);
    d.teachers = d.teachers.map((t) => (t.id === LEGACY_DEMO_TEACHER_ID ? { ...t, id: DEMO_TEACHER.id } : t));
    d.students = d.students.map((st) => (st.teacherId === LEGACY_DEMO_TEACHER_ID ? { ...st, teacherId: DEMO_TEACHER.id } : st));
    d.assignments = d.assignments.map((a) => (a.teacherId === LEGACY_DEMO_TEACHER_ID ? { ...a, teacherId: mapId(a.teacherId) } : a));
    d.units = d.units.map((u) => (u.teacherId === LEGACY_DEMO_TEACHER_ID ? { ...u, teacherId: null } : u));
    // migration: data created before teacher accounts existed belongs to the demo class THAYHUY
    if (!supabaseConfigured) {
      // Local Demo always has the demo account; legacy (pre-account) data belongs to its class
      if (!d.teachers.some((t) => t.id === DEMO_TEACHER.id)) d.teachers.push({ ...DEMO_TEACHER });
      d.students = d.students.map((st) => (st.teacherId === undefined || st.teacherId === null ? { ...st, teacherId: DEMO_TEACHER.id } : st));
    }
    d.students = d.students.map((st) => (st.teacherId === undefined ? { ...st, teacherId: null } : st));
    const owner = new Map(d.students.map((st) => [st.id, st.teacherId]));
    d.assignments = d.assignments.map((a) => (a.teacherId ? a : { ...a, teacherId: owner.get(a.studentId) ?? null }));
    delete d.activity; // legacy field (activity is now derived from assignments)
    return d;
  } catch {
    return null;
  }
}

/** True when the app started from a local cache (cloud mode) — UI can render instantly while the server loads. */
export let startedFromCache = false;

function load(): DB {
  let fromStorage: DB | null = null;
  try {
    fromStorage = safeParse(localStorage.getItem(KEY));
  } catch {
    fromStorage = null;
  }
  if (fromStorage) {
    startedFromCache = true;
    persist(fromStorage); // write back any migration done while parsing
    return fromStorage;
  }
  // Cloud mode never invents data locally: it starts empty and is filled from Supabase (or the 1-click seed).
  const initial = supabaseConfigured ? emptyDB() : buildSeed();
  persist(initial);
  return initial;
}

let saveError = false;
let lastRaw: string | null = null;
function persist(d: DB) {
  try {
    lastRaw = JSON.stringify(d);
    localStorage.setItem(KEY, lastRaw);
    saveError = false;
  } catch {
    saveError = true;
  }
}

let db: DB = load();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Change hooks (used by the Supabase sync layer to push local edits). Remote-applied changes don't fire these. */
type ChangeHook = (prev: DB, next: DB) => void;
const changeHooks = new Set<ChangeHook>();
export function onLocalChange(h: ChangeHook) {
  changeHooks.add(h);
  return () => changeHooks.delete(h);
}

// Cross-tab sync for Local Demo: teacher tab ⇄ student tab in the same browser.
// In cloud mode every tab is fed by Supabase Realtime instead (adopting another tab's whole snapshot
// could roll back edits this tab already pushed).
if (typeof window !== 'undefined' && !supabaseConfigured) {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    const next = safeParse(e.newValue);
    if (next) {
      lastRaw = e.newValue;
      db = next;
      emit();
    }
  });
}

export function getDB() {
  return db;
}

export function hasSaveError() {
  return saveError;
}

function refreshFromOtherTab() {
  if (supabaseConfigured) return;
  // pick up a write from another tab that this tab hasn't processed yet (avoids last-write-wins rollbacks)
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null && raw !== lastRaw) {
      const fresh = safeParse(raw);
      if (fresh) {
        db = fresh;
        lastRaw = raw;
      }
    }
  } catch {
    /* storage unavailable — keep in-memory db */
  }
}

/** Local edit: persist to cache, notify UI, and let the sync layer push it to Supabase. */
export function update(recipe: (d: Draft<DB>) => void) {
  refreshFromOtherTab();
  const prev = db;
  db = produce(db, recipe);
  if (db === prev) return;
  persist(db);
  changeHooks.forEach((h) => h(prev, db));
  emit();
}

/** Change that came FROM Supabase (hydrate / Realtime): persist + notify, but never push back. */
export function applyRemote(recipe: (d: Draft<DB>) => void) {
  refreshFromOtherTab();
  const prev = db;
  db = produce(db, recipe);
  if (db === prev) return;
  persist(db);
  emit();
}

/** Replace the whole DB. `push` = treat as a local edit (import / seed) so the diff is uploaded. */
export function replaceDB(next: DB, opts: { push: boolean }) {
  const prev = db;
  db = next;
  persist(db);
  if (opts.push) changeHooks.forEach((h) => h(prev, db));
  emit();
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

// ───────────── Per-teacher view ─────────────
// Teacher screens see only their own class: their students, those students' assignments/progress/personal
// words, plus the shared sample library and the units they created. Writes still go through the raw DB.
let viewTeacherId: string | null = null;
let viewCache: { src: DB; tid: string | null; out: DB } | null = null;

export function setViewTeacher(id: string | null) {
  if (id === viewTeacherId) return;
  viewTeacherId = id;
  emit();
}

export function scopeForTeacher(d: DB, tid: string): DB {
  const units = d.units.filter((u) => !u.teacherId || u.teacherId === tid);
  const unitIds = new Set(units.map((u) => u.id));
  const students = d.students.filter((s) => s.teacherId === tid);
  const sids = new Set(students.map((s) => s.id));
  const assignments = d.assignments.filter((a) => sids.has(a.studentId));
  const aids = new Set(assignments.map((a) => a.id));
  const stats: DB['stats'] = {};
  for (const id of sids) if (d.stats[id]) stats[id] = d.stats[id];
  const runs: DB['runs'] = {};
  for (const [k, v] of Object.entries(d.runs)) {
    if (aids.has(k) || (k.startsWith('practice:') && sids.has(k.split(':')[1]))) runs[k] = v;
  }
  return {
    ...d,
    units,
    students,
    assignments,
    stats,
    runs,
    words: d.words.filter((w) => (w.ownerStudentId ? sids.has(w.ownerStudentId) : !!w.unitId && unitIds.has(w.unitId))),
  };
}

function getView(): DB {
  if (!viewTeacherId) return db;
  if (viewCache && viewCache.src === db && viewCache.tid === viewTeacherId) return viewCache.out;
  viewCache = { src: db, tid: viewTeacherId, out: scopeForTeacher(db, viewTeacherId) };
  return viewCache.out;
}

/** Store snapshot for components — scoped to the signed-in teacher on teacher screens. */
export function useDB(): DB {
  return useSyncExternalStore(subscribe, getView, getView);
}

export function resetToSeed() {
  const seeded = buildSeed();
  seeded.settings = db.settings;
  // keep every other teacher account on this device (only the sample data is restored)
  seeded.teachers = [...seeded.teachers, ...db.teachers.filter((t) => !seeded.teachers.some((x) => x.id === t.id))];
  // …and every other teacher's class: their students, assignments, personal words, progress, runs and own units
  const otherStudents = db.students.filter((st) => st.teacherId && st.teacherId !== DEMO_TEACHER.id);
  const sids = new Set(otherStudents.map((st) => st.id));
  const otherUnits = db.units.filter((u) => u.teacherId && u.teacherId !== DEMO_TEACHER.id);
  const uids = new Set(otherUnits.map((u) => u.id));
  seeded.students.push(...otherStudents);
  seeded.units.push(...otherUnits);
  seeded.words.push(...db.words.filter((w) => (w.ownerStudentId && sids.has(w.ownerStudentId)) || (w.unitId && uids.has(w.unitId))));
  seeded.assignments.push(...db.assignments.filter((a) => sids.has(a.studentId)));
  for (const id of sids) if (db.stats[id]) seeded.stats[id] = db.stats[id];
  for (const [k, v] of Object.entries(db.runs)) if (seeded.assignments.some((a) => a.id === k) || sids.has(k.split(':')[1])) seeded.runs[k] = v;
  replaceDB(seeded, { push: true });
}

export function exportData(): string {
  const { settings, teachers, ...rest } = db;
  // never export password hashes
  const safeTeachers = teachers.map(({ passwordHash: _ph, ...t }) => t);
  return JSON.stringify({ ...rest, teachers: safeTeachers, settings: { ...settings, apiKey: '' } }, null, 2);
}

export function importData(json: string): boolean {
  const parsed = safeParse(json);
  if (!parsed) return false;
  parsed.settings = db.settings; // device settings (incl. API key) are never taken from a file
  // keep this device's password hashes (exports never contain them)
  parsed.teachers = parsed.teachers.map((t) => ({ ...t, passwordHash: t.passwordHash || db.teachers.find((x) => x.id === t.id)?.passwordHash }));
  replaceDB(parsed, { push: true });
  return true;
}

export { applyResultToStats } from './progress';

// ───────────────────────── Selectors ─────────────────────────

export function wordsOfUnit(d: DB, unitId: string) {
  return d.words.filter((w) => w.unitId === unitId);
}

/** All words a student owns: words of attached units + personal words. */
export function studentWordPool(d: DB, student: Student): Word[] {
  const units = new Set(student.unitIds);
  return d.words.filter(
    (w) => (w.unitId && units.has(w.unitId)) || w.ownerStudentId === student.id,
  );
}

export function levelOf(d: DB, studentId: string, wordId: string): WordStat['level'] {
  return d.stats[studentId]?.[wordId]?.level || 'new';
}

export function weakWords(d: DB, student: Student): Word[] {
  const pool = studentWordPool(d, student);
  const st = d.stats[student.id] || {};
  return pool
    .filter((w) => st[w.id]?.level === 'learning')
    .sort((a, b) => (st[b.id]?.wrongTotal || 0) - (st[a.id]?.wrongTotal || 0));
}

export function studentBySlug(d: DB, slug: string) {
  return d.students.find((s) => s.slug === slug);
}

export function unitLabel(u?: Unit) {
  if (!u) return 'Từ riêng';
  return `Lớp ${u.grade} · Unit ${u.number}: ${u.title}`;
}

export function unitShort(u?: Unit) {
  if (!u) return 'Từ riêng';
  return `L${u.grade} · U${u.number}`;
}


/** Activity feed derived from assignment timestamps (works identically in Local Demo and Supabase mode). */
export function activityFeed(d: DB, limit = 14): ActivityEvent[] {
  const ev: ActivityEvent[] = [];
  for (const a of d.assignments) {
    ev.push({ id: a.id + ':a', at: a.createdAt, studentId: a.studentId, kind: 'assigned', text: `Đã giao bài "${a.title}" (${a.wordIds.length} từ)` });
    if (a.acceptedAt) ev.push({ id: a.id + ':n', at: a.acceptedAt, studentId: a.studentId, kind: 'accepted', text: `Đã nhận bài "${a.title}"${a.status === 'in_progress' ? ' — đang làm bài' : ''}` });
    if (a.completedAt && a.result) {
      const r = a.result;
      const mistakes = Object.values(r.wrongCounts).reduce((x, y) => x + y, 0);
      ev.push({
        id: a.id + ':c',
        at: a.completedAt,
        studentId: a.studentId,
        kind: 'completed',
        text: `Hoàn thành 100% "${a.title}" — đúng ngay ${r.firstTryCorrect}/${r.totalWords} từ, ${mistakes} lượt sai, ${r.retryCount} vòng lặp`,
      });
    }
  }
  return ev.sort((x, y) => y.at - x.at).slice(0, limit);
}
