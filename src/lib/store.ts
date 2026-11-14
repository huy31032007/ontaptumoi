import { useSyncExternalStore } from 'react';
import { produce, type Draft } from 'immer';
import type {
  ActivityEvent,
  Assignment,
  RunPlan,
  RunState,
  Settings,
  Student,
  Unit,
  Word,
  WordStat,
} from './types';
import { buildSeed } from './seed';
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
  return { version: 1, units: [], words: [], students: [], assignments: [], stats: {}, runs: {}, settings };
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

export function useDB(): DB {
  return useSyncExternalStore(subscribe, getDB, getDB);
}

export function resetToSeed() {
  const seeded = buildSeed();
  seeded.settings = db.settings;
  replaceDB(seeded, { push: true });
}

export function exportData(): string {
  const { settings, ...rest } = db;
  return JSON.stringify({ ...rest, settings: { ...settings, apiKey: '' } }, null, 2);
}

export function importData(json: string): boolean {
  const parsed = safeParse(json);
  if (!parsed) return false;
  parsed.settings = db.settings; // device settings (incl. API key) are never taken from a file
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
