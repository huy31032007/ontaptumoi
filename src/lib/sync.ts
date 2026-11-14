/**
 * Supabase sync layer (Graceful Hybrid Mode) — v2 after the Fable 5.2 adversarial review.
 *
 *   UI ──update()──► store (immer + localStorage cache, 0 ms) ──column diff──► OUTBOX (per tab, persisted)
 *                       ▲                                                            │ flush (FK order)
 *                       └── applyRemote() ◄── Realtime postgres_changes ◄── Supabase ◄┘
 *
 * Guarantees
 *  • Column-level patches: an existing row is only ever sent the columns this device actually changed.
 *    A teacher deleting a word never re-sends a student's session_state, and a student never re-sends
 *    teacher-owned columns. Existing rows are written with UPDATE … WHERE id → a row deleted elsewhere
 *    can never be resurrected by a stale patch. Only genuine creations use INSERT/UPSERT.
 *  • Hybrid logical clocks: `rev` (teacher-owned columns / whole row) and `session_rev` (student-owned
 *    assignment columns) are max(wall clock, highest rev ever observed)+1, so clock skew between
 *    devices cannot make a newer write look older. The database enforces it too (BEFORE UPDATE
 *    triggers in schema.sql drop stale writes and keep assignment status monotonic).
 *  • Realtime events are applied per clock and only when newer than what this device holds;
 *    pending local edits for the same row always win (they are about to be written).
 *  • Hydrate (start, scope change, every Realtime (re)subscribe) = server snapshot, keeping local
 *    values that are provably newer, plus the outbox overlay. Stale outbox patches are discarded.
 *  • Permanent row errors go to a dead-letter list instead of blocking the queue forever.
 */
import { useSyncExternalStore } from 'react';
import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase, setKeepaliveFetch, clientFor, type AuthRole } from './supabase';
import { STORAGE_KEY, applyRemote, emptyDB, getDB, onLocalChange, replaceDB, type DB, type StoredRun } from './store';
import { buildSeed } from './seed';
import type { Assignment, AssignmentResult, Mode, Pos, Student, Unit, Word, WordStat } from './types';
import { letterHint } from './utils';

// ───────────────────────── Status (banner / pill) ─────────────────────────

export interface DeadLetter {
  table: string;
  id: string;
  message: string;
  at: number;
}

export interface SyncStatus {
  mode: 'local' | 'cloud';
  phase: 'idle' | 'connecting' | 'ready' | 'error';
  realtime: 'off' | 'connecting' | 'live' | 'error';
  pending: number;
  remoteEmpty: boolean;
  seeding: boolean;
  error?: string;
  lastSyncedAt?: number;
  deadLetters: DeadLetter[];
}

let status: SyncStatus = {
  mode: supabase ? 'cloud' : 'local',
  phase: supabase ? 'connecting' : 'idle',
  realtime: 'off',
  pending: 0,
  remoteEmpty: false,
  seeding: false,
  deadLetters: [],
};
const statusListeners = new Set<() => void>();
function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  statusListeners.forEach((l) => l());
}
export function getSyncStatus() {
  return status;
}
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      statusListeners.add(l);
      return () => statusListeners.delete(l);
    },
    getSyncStatus,
    getSyncStatus,
  );
}
export function dismissDeadLetters() {
  setStatus({ deadLetters: [] });
}

// ───────────────────────── Rows & mapping ─────────────────────────

type Table = 'units' | 'students' | 'vocabulary' | 'student_word_progress' | 'assignments';
const TABLES: Table[] = ['units', 'students', 'vocabulary', 'assignments', 'student_word_progress']; // FK-safe insert order
const DELETE_ORDER: Table[] = [...TABLES].reverse();
type Row = Record<string, unknown> & { id: string; rev?: number; session_rev?: number };

/** assignment columns owned by the student device (versioned by session_rev) */
const STUDENT_COLS = [
  'status', 'session_state', 'retry_count', 'missed_words_log', 'duration_seconds', 'result',
  'seen_by_student', 'accepted_at', 'started_at', 'completed_at',
] as const;
const isStudentCol = (c: string) => (STUDENT_COLS as readonly string[]).includes(c);

const iso = (t?: number | null) => (t ? new Date(t).toISOString() : null);
const isoReq = (t?: number | null) => new Date(t || Date.now()).toISOString();
const ms = (s: unknown) => (typeof s === 'string' && s ? Date.parse(s) : undefined);
const LEVEL_TO_NUM = { new: 0, learning: 50, mastered: 100 } as const;
const NUM_TO_LEVEL: Record<number, WordStat['level']> = { 0: 'new', 50: 'learning', 100: 'mastered' };

const unitRow = (u: Unit): Row => ({
  id: u.id, grade: u.grade, unit_number: u.number, title: u.title, topic: u.topic || '', description: u.description || '',
  grammar_content: u.grammar || '', created_at: isoReq(u.createdAt), teacher_id: u.teacherId ?? null,
});
const rowToUnit = (r: Row): Unit => ({
  id: r.id, grade: Number(r.grade), number: Number(r.unit_number), title: String(r.title), topic: (r.topic as string) || undefined,
  description: (r.description as string) || '', grammar: (r.grammar_content as string) || '', createdAt: ms(r.created_at) || Date.now(),
  teacherId: (r.teacher_id as string) || null,
});
const studentRow = (s: Student): Row => ({
  id: s.id, name: s.name, slug: s.slug, grade: s.grade, assigned_unit_ids: s.unitIds, streak_days: s.streakDays || 0,
  last_study_date: s.lastStudyDate || null, color: s.color, created_at: isoReq(s.createdAt),
  teacher_id: s.teacherId ?? null, joined_via: s.joinedVia || 'teacher',
});
const rowToStudent = (r: Row): Student => ({
  id: r.id, name: String(r.name), slug: String(r.slug), grade: Number(r.grade), unitIds: (r.assigned_unit_ids as string[]) || [],
  streakDays: Number(r.streak_days) || 0, lastStudyDate: (r.last_study_date as string) || null, color: String(r.color || '#D97736'),
  createdAt: ms(r.created_at) || Date.now(), teacherId: (r.teacher_id as string) || null,
  joinedVia: (r.joined_via as Student['joinedVia']) || 'teacher',
});
const wordRow = (w: Word): Row => ({
  id: w.id, unit_id: w.unitId, custom_student_id: w.ownerStudentId, word: w.word, part_of_speech: w.pos, ipa: w.ipa, meaning: w.meaning,
  topic: w.topic, hint_pattern: letterHint(w.word).pattern, context_sentence: w.cloze, example_sentence: w.example,
  distractors: w.distractors, created_at: isoReq(w.createdAt),
});
const rowToWord = (r: Row): Word => ({
  id: r.id, unitId: (r.unit_id as string) || null, ownerStudentId: (r.custom_student_id as string) || null, word: String(r.word),
  pos: r.part_of_speech as Pos, ipa: String(r.ipa || ''), meaning: String(r.meaning || ''), topic: String(r.topic || ''),
  example: String(r.example_sentence || ''), cloze: String(r.context_sentence || ''),
  distractors: Array.isArray(r.distractors) ? (r.distractors as string[]) : [], createdAt: ms(r.created_at) || Date.now(),
});
const progressId = (sid: string, wid: string) => `${sid}:${wid}`;
const progressRow = (sid: string, wid: string, st: WordStat): Row => ({
  id: progressId(sid, wid), student_id: sid, vocab_id: wid, mastery_level: LEVEL_TO_NUM[st.level], total_attempts: st.assignmentsDone,
  wrong_count: st.wrongTotal, last_practiced_at: iso(st.lastAt),
});
const rowToProgress = (r: Row): WordStat => ({
  level: NUM_TO_LEVEL[Number(r.mastery_level)] || 'new', wrongTotal: Number(r.wrong_count) || 0,
  assignmentsDone: Number(r.total_attempts) || 0, lastAt: ms(r.last_practiced_at) || 0,
});
function assignmentRow(a: Assignment, run: StoredRun | undefined): Row {
  const live = run?.state;
  return {
    id: a.id, student_id: a.studentId, teacher_id: a.teacherId ?? null, title: a.title, kind: a.kind, source_label: a.sourceLabel, unit_ids: a.unitIds || [],
    word_ids: a.wordIds, filter_strategy: a.filterStrategy || (a.kind === 'weak' ? 'weak' : 'smart'), modes_order: a.modes,
    mode_word_ids: a.modeWordIds || {}, assigned_at: isoReq(a.createdAt),
    // ── student-owned ──
    status: a.status,
    session_state: a.status === 'in_progress' && run ? run : null,
    retry_count: a.result?.retryCount ?? live?.retryCount ?? 0,
    missed_words_log: a.result
      ? { wrongCounts: a.result.wrongCounts, firstMissed: a.result.firstMissed }
      : live
        ? { wrongCounts: live.missed, firstMissed: live.firstMissed }
        : {},
    duration_seconds: Math.round((a.result?.activeMs ?? live?.activeMs ?? 0) / 1000),
    result: a.result ?? null,
    seen_by_student: !!a.seenByStudent,
    accepted_at: iso(a.acceptedAt), started_at: iso(a.startedAt), completed_at: iso(a.completedAt),
  };
}
function rowToAssignment(r: Row): { a: Assignment; run: StoredRun | null } {
  const ss = r.session_state as StoredRun | null;
  return {
    a: {
      id: r.id, studentId: String(r.student_id), teacherId: (r.teacher_id as string) || null, title: String(r.title), kind: (r.kind as Assignment['kind']) || 'standard',
      sourceLabel: String(r.source_label || ''), unitIds: (r.unit_ids as string[]) || [],
      filterStrategy: (r.filter_strategy as Assignment['filterStrategy']) || 'smart', wordIds: (r.word_ids as string[]) || [],
      modes: ((r.modes_order as string[]) || []) as Mode[], modeWordIds: (r.mode_word_ids as Assignment['modeWordIds']) || {},
      status: r.status as Assignment['status'], createdAt: ms(r.assigned_at) || Date.now(), acceptedAt: ms(r.accepted_at),
      startedAt: ms(r.started_at), completedAt: ms(r.completed_at), result: (r.result as AssignmentResult) || undefined,
      seenByStudent: !!r.seen_by_student,
    },
    run: r.status === 'in_progress' && ss && ss.plan && ss.state ? ss : null,
  };
}

// ───────────────────────── Hybrid logical clock ─────────────────────────

let clock = 0;
function tick() {
  clock = Math.max(Date.now(), clock + 1);
  return clock;
}
function observe(r?: unknown) {
  const n = Number(r);
  if (Number.isFinite(n) && n > clock) clock = n;
}
/** highest version this device holds per `${table}:${id}` (and `assignments~s:${id}` for session_rev) */
const known = new Map<string, number>();
const kRev = (t: Table, id: string) => `${t}:${id}`;
const kSes = (id: string) => `assignments~s:${id}`;
const localDeletes = new Set<string>();

// ───────────────────────── Outbox (per tab, persisted) ─────────────────────────

interface Op {
  kind: 'insert' | 'patch';
  row: Row;
  seq: number;
  /** which auth session wrote it (RLS) — sent with the matching Supabase client */
  role?: AuthRole;
}
type Outbox = Record<Table, { ops: Record<string, Op>; del: string[]; delRole?: Record<string, AuthRole> }>;
/** role of the screen currently producing edits */
let activeRole: AuthRole = 'teacher';
// ops from older outboxes have no role: they were written by the teacher screens
const sbFor = (role?: AuthRole) => clientFor(role ?? 'teacher');
const sbActive = () => clientFor(activeRole);
const blank = (): Outbox => ({
  units: { ops: {}, del: [] }, students: { ops: {}, del: [] }, vocabulary: { ops: {}, del: [] },
  assignments: { ops: {}, del: [] }, student_word_progress: { ops: {}, del: [] },
});

const OUTBOX_PREFIX = `${STORAGE_KEY}:outbox:`;
const HB_SUFFIX = ':hb';
/**
 * Stable per tab (survives F5 so unsent edits are picked straight back up), but a *duplicated* tab
 * (which copies sessionStorage) sees a live heartbeat on that id and takes a fresh one.
 */
function tabId(): string {
  const fresh = () => Math.random().toString(36).slice(2, 10);
  try {
    let id = sessionStorage.getItem('inkwell.tab');
    const hb = id ? Number(localStorage.getItem(OUTBOX_PREFIX + id + HB_SUFFIX) || 0) : 0;
    if (!id || Date.now() - hb < 8000) {
      id = fresh();
      sessionStorage.setItem('inkwell.tab', id);
    }
    return id;
  } catch {
    return fresh();
  }
}
const OUTBOX_KEY = OUTBOX_PREFIX + tabId();
let seq = 0;
let outbox: Outbox = blank();

function readOutbox(key: string): Outbox | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const o = JSON.parse(raw) as Outbox;
    const b = blank();
    for (const t of TABLES) if (o[t]) b[t] = { ops: o[t].ops || {}, del: o[t].del || [], delRole: o[t].delRole || {} };
    return b;
  } catch {
    return null;
  }
}
function mergeOutbox(into: Outbox, from: Outbox) {
  for (const t of TABLES) {
    for (const [id, op] of Object.entries(from[t].ops)) {
      const cur = into[t].ops[id];
      if (!cur) into[t].ops[id] = { ...op, seq: ++seq };
      else cur.row = { ...op.row, ...cur.row }; // ours is newer
    }
    for (const id of from[t].del) {
      if (!into[t].del.includes(id)) into[t].del.push(id);
      if (from[t].delRole?.[id]) (into[t].delRole ||= {})[id] = from[t].delRole![id];
    }
  }
}
/** Adopt outboxes of tabs that were closed with unsent changes (no heartbeat for 15 s). */
function adoptOrphans(): boolean {
  let adopted = false;
  try {
    const now = Date.now();
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(OUTBOX_PREFIX) || k.endsWith(HB_SUFFIX) || k === OUTBOX_KEY) continue;
      const hb = Number(localStorage.getItem(k + HB_SUFFIX) || 0);
      if (now - hb < 15000) continue; // that tab is alive and owns its queue
      const o = readOutbox(k);
      if (o) {
        mergeOutbox(outbox, o);
        adopted = true;
      }
      localStorage.removeItem(k);
      localStorage.removeItem(k + HB_SUFFIX);
    }
  } catch {
    /* ignore */
  }
  return adopted;
}
function heartbeat() {
  try {
    localStorage.setItem(OUTBOX_KEY + HB_SUFFIX, String(Date.now()));
  } catch {
    /* ignore */
  }
}
function saveOutbox() {
  try {
    if (pendingCount()) localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
    else localStorage.removeItem(OUTBOX_KEY);
  } catch {
    /* quota — in-memory outbox still flushes */
  }
  setStatus({ pending: pendingCount() });
}
function pendingCount() {
  return TABLES.reduce((n, t) => n + Object.keys(outbox[t].ops).length + outbox[t].del.length, 0);
}

function queueInsert(t: Table, row: Row) {
  outbox[t].del = outbox[t].del.filter((x) => x !== row.id);
  localDeletes.delete(kRev(t, row.id));
  row.rev = tick();
  if (t === 'assignments') row.session_rev = row.rev;
  outbox[t].ops[row.id] = { kind: 'insert', row, seq: ++seq, role: activeRole };
  known.set(kRev(t, row.id), row.rev);
  if (t === 'assignments') known.set(kSes(row.id), row.rev);
}
function queuePatch(t: Table, id: string, cols: Record<string, unknown>, clockCol: 'rev' | 'session_rev') {
  const key = clockCol === 'rev' ? kRev(t, id) : kSes(id);
  const v = Math.max(tick(), (known.get(key) || 0) + 1);
  observe(v);
  known.set(key, v);
  const cur = outbox[t].ops[id];
  if (cur) {
    cur.row = { ...cur.row, ...cols, [clockCol]: v };
    cur.seq = ++seq;
  } else outbox[t].ops[id] = { kind: 'patch', row: { id, ...cols, [clockCol]: v }, seq: ++seq, role: activeRole };
}
function queueDelete(t: Table, id: string) {
  delete outbox[t].ops[id];
  if (!outbox[t].del.includes(id)) outbox[t].del.push(id);
  (outbox[t].delRole ||= {})[id] = activeRole;
  localDeletes.add(kRev(t, id));
}

// ───────────────────────── Local diff → outbox ─────────────────────────

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function diffCols(prev: Row, next: Row, cols: readonly string[]): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let any = false;
  for (const c of cols) {
    if (!same(prev[c], next[c])) {
      out[c] = next[c];
      any = true;
    }
  }
  return any ? out : null;
}

function diffList<T extends { id: string }>(t: Table, prev: T[], next: T[], toRow: (x: T) => Row) {
  const pm = new Map(prev.map((x) => [x.id, x]));
  const nm = new Map(next.map((x) => [x.id, x]));
  for (const x of next) {
    const p = pm.get(x.id);
    if (p === x) continue;
    if (!p) {
      queueInsert(t, toRow(x));
      continue;
    }
    const nr = toRow(x);
    const cols = diffCols(toRow(p), nr, Object.keys(nr).filter((c) => c !== 'id' && c !== 'created_at'));
    if (cols) queuePatch(t, x.id, cols, 'rev');
  }
  for (const x of prev) if (!nm.has(x.id)) queueDelete(t, x.id);
}

function onLocal(prev: DB, next: DB) {
  if (!supabase) return;
  diffList('units', prev.units, next.units, unitRow);
  diffList('students', prev.students, next.students, studentRow);
  diffList('vocabulary', prev.words, next.words, wordRow);

  const pa = new Map(prev.assignments.map((a) => [a.id, a]));
  const na = new Set(next.assignments.map((a) => a.id));
  for (const a of next.assignments) {
    const p = pa.get(a.id);
    if (p === a && prev.runs[a.id] === next.runs[a.id]) continue;
    const nr = assignmentRow(a, next.runs[a.id]);
    if (!p) {
      queueInsert('assignments', nr);
      continue;
    }
    const pr = assignmentRow(p, prev.runs[a.id]);
    const tc = diffCols(pr, nr, Object.keys(nr).filter((c) => c !== 'id' && !isStudentCol(c)));
    if (tc) queuePatch('assignments', a.id, tc, 'rev');
    const sc = diffCols(pr, nr, STUDENT_COLS);
    if (sc) queuePatch('assignments', a.id, sc, 'session_rev');
  }
  for (const a of prev.assignments) if (!na.has(a.id)) queueDelete('assignments', a.id);

  if (prev.stats !== next.stats) {
    const alive = new Set(next.students.map((s) => s.id));
    for (const sid of new Set([...Object.keys(prev.stats), ...Object.keys(next.stats)])) {
      const ps = prev.stats[sid] || {};
      const ns = next.stats[sid] || {};
      if (ps === ns || !alive.has(sid)) continue; // removed students cascade on the server
      for (const [wid, st] of Object.entries(ns)) {
        if (ps[wid] === st) continue;
        const r = progressRow(sid, wid, st);
        if (!ps[wid]) queueInsert('student_word_progress', r);
        else {
          const cols = diffCols(progressRow(sid, wid, ps[wid]), r, ['mastery_level', 'total_attempts', 'wrong_count', 'last_practiced_at']);
          if (cols) queuePatch('student_word_progress', r.id, cols, 'rev');
        }
      }
      for (const wid of Object.keys(ps)) if (!(wid in ns)) queueDelete('student_word_progress', progressId(sid, wid));
    }
  }
  saveOutbox();
  scheduleFlush(200);
}

// ───────────────────────── Flush ─────────────────────────

let flushTimer: number | undefined;
let flushing: Promise<void> | null = null;
let backoff = 0;

function scheduleFlush(delay: number) {
  if (!supabase) return;
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => void flushNow(), delay);
}

interface PgError {
  code?: string;
  message: string;
  details?: string;
}

/** Errors that will never succeed on retry → dead-letter the row instead of blocking the queue. */
function isPermanent(e: PgError): boolean {
  const c = e.code || '';
  // Only errors about THIS row's data are permanent. Config problems (42xxx: missing table/column,
  // RLS/grant; PGRST2xx: schema cache) must keep the queue intact until schema.sql is fixed.
  // 42501 = rejected by Row Level Security for THIS row (another account's data, expired role…): drop it, don't block
  return /^(22|23)/.test(c) || c === '42501' || /^PGRST1\d\d$/.test(c) || /row-level security/i.test(e.message || '');
}
function deadLetter(t: Table, id: string, e: PgError) {
  console.warn(`[sync] ${t}/${id} bị loại khỏi hàng đợi:`, e.message);
  setStatus({ deadLetters: [...status.deadLetters, { table: t, id, message: e.message, at: Date.now() }].slice(-20) });
}

function doneOp(t: Table, op: Op) {
  if (outbox[t].ops[op.row.id]?.seq === op.seq) delete outbox[t].ops[op.row.id];
}

async function sendInserts(t: Table, all: Op[]) {
  for (const role of ['teacher', 'student'] as AuthRole[]) {
    const ops = all.filter((o) => (o.role ?? 'teacher') === role);
    if (ops.length) await sendInsertsAs(t, ops, sbFor(role));
  }
}

async function sendInsertsAs(t: Table, ops: Op[], sb: ReturnType<typeof clientFor>) {
  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const { error } = await sb.from(t).upsert(chunk.map((o) => o.row), { onConflict: 'id' });
    if (!error) {
      chunk.forEach((o) => doneOp(t, o));
      continue;
    }
    if (!isPermanent(error as PgError)) throw error;
    // isolate the bad rows; the rest still go through
    for (const op of chunk) {
      const r = await sb.from(t).upsert([op.row], { onConflict: 'id' });
      if (!r.error) {
        doneOp(t, op);
        continue;
      }
      const e = r.error as PgError;
      if (e.code === '23505' && t === 'students') {
        // slug already taken on another device → make it unique (patch locally too)
        const slug = `${op.row.slug}-${Math.random().toString(36).slice(2, 5)}`;
        op.row = { ...op.row, slug };
        applyRemote((d) => {
          const st = d.students.find((x) => x.id === op.row.id);
          if (st) st.slug = slug;
        });
        const r2 = await sb.from(t).upsert([op.row], { onConflict: 'id' });
        if (!r2.error) {
          doneOp(t, op);
          continue;
        }
      }
      if (!isPermanent(e)) throw e;
      if (e.code !== '23503') deadLetter(t, op.row.id, e); // 23503 = parent deleted meanwhile → obsolete, drop quietly
      doneOp(t, op);
    }
  }
}

async function sendPatch(t: Table, op: Op) {
  const { id, ...cols } = op.row;
  const clockCols = t === 'assignments' ? 'id,rev,session_rev' : 'id,rev';
  const { data, error } = await sbFor(op.role).from(t).update(cols).eq('id', id).select(clockCols);
  if (error) {
    if (!isPermanent(error as PgError)) throw error;
    deadLetter(t, id, error as PgError);
    doneOp(t, op);
    return;
  }
  doneOp(t, op);
  const kept = (data as unknown as Row[] | null)?.[0];
  const rejected =
    !kept ||
    (op.row.rev !== undefined && Number(kept.rev) !== op.row.rev) ||
    (op.row.session_rev !== undefined && Number(kept.session_rev) !== op.row.session_rev);
  // deleted elsewhere, or the server kept a newer version (rev trigger / monotonic status) → adopt server truth
  if (rejected) await refetchRow(t, id, op.role);
}

async function refetchRow(t: Table, id: string, role?: AuthRole) {
  const { data, error } = await sbFor(role).from(t).select('*').eq('id', id);
  if (error) return;
  const row = (data as Row[] | null)?.[0];
  if (outbox[t].ops[id]) return; // a newer local edit is queued; it will be re-validated on its own flush
  if (!row) {
    applyRemote((d) => removeRow(d as DB, t, id));
    return;
  }
  observe(row.rev);
  observe(row.session_rev);
  known.set(kRev(t, id), Number(row.rev || 0));
  if (t === 'assignments') known.set(kSes(id), Number(row.session_rev || 0));
  applyRemote((d) => applyRow(d as DB, t, row));
}

export function flushNow(): Promise<void> {
  if (!supabase) return Promise.resolve();
  if (flushing) return flushing.then(() => (pendingCount() ? flushNow() : undefined));
  flushing = (async () => {
    try {
      for (const t of TABLES) {
        const ops = Object.values(outbox[t].ops);
        const inserts = ops.filter((o) => o.kind === 'insert');
        if (inserts.length) await sendInserts(t, inserts);
        for (const op of ops) if (op.kind === 'patch') await sendPatch(t, op);
        if (ops.length) saveOutbox();
      }
      for (const t of DELETE_ORDER) {
        const ids = outbox[t].del.slice();
        for (const role of ['teacher', 'student'] as AuthRole[]) {
          const mine = ids.filter((id) => (outbox[t].delRole?.[id] ?? 'teacher') === role);
          for (let i = 0; i < mine.length; i += 200) {
            const { error } = await sbFor(role).from(t).delete().in('id', mine.slice(i, i + 200));
            if (error) throw error;
          }
        }
        if (ids.length) {
          outbox[t].del = outbox[t].del.filter((x) => !ids.includes(x));
          saveOutbox();
        }
      }
      backoff = 0;
      setStatus({ lastSyncedAt: Date.now(), error: status.phase === 'error' ? status.error : undefined });
    } catch (e) {
      backoff = Math.min(30000, Math.max(2000, backoff * 2));
      setStatus({ error: `Chưa lưu được lên Supabase: ${describe(e)} — tự thử lại sau ${Math.round(backoff / 1000)} giây.` });
      scheduleFlush(backoff);
    } finally {
      flushing = null;
      if (pendingCount() && backoff === 0) scheduleFlush(60);
    }
  })();
  return flushing;
}

export function describe(e: unknown): string {
  const err = e as PgError;
  if (!err) return 'lỗi không xác định';
  const m = err.message || String(e);
  if (err.code === 'PGRST205' || err.code === '42P01' || /does not exist|Could not find the table/i.test(m))
    return 'chưa có bảng — hãy chạy file supabase/schema.sql trong SQL Editor';
  if (err.code === '42703' || err.code === 'PGRST204') return 'schema đã cũ — hãy chạy lại supabase/schema.sql';
  if (err.code === '42501' || /row-level security|permission denied/i.test(m)) return 'bị chặn quyền (RLS/GRANT) — kiểm tra phần policy trong schema.sql';
  if (/Invalid API key|JWT|apikey/i.test(m)) return 'khóa VITE_SUPABASE_ANON_KEY không hợp lệ';
  if (/Failed to fetch|NetworkError|network|Load failed/i.test(m)) return 'mất kết nối mạng';
  return m;
}

// ───────────────────────── Hydrate ─────────────────────────

export type SyncScope =
  | { kind: 'teacher'; teacherId: string }
  /** `as`: which auth session reads it — the student's own (anonymous) one, or the teacher previewing a student */
  | { kind: 'student'; slug: string; as: AuthRole }
  | null;
let scope: SyncScope = null;
let scopedStudentId: string | null = null;
/** teacher scope: ids of this teacher's students (to ignore other classes' Realtime events) */
let myStudentIds = new Set<string>();
let lastRefreshAt = 0;

type Filter = 'all' | { eq: [string, string] } | { or: string } | { in: [string, string[]] };
async function fetchAll(t: Table, f: Filter = 'all'): Promise<Row[]> {
  const out: Row[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    let q = sbActive().from(t).select('*');
    if (f !== 'all' && 'eq' in f) q = q.eq(f.eq[0], f.eq[1]);
    if (f !== 'all' && 'or' in f) q = q.or(f.or);
    if (f !== 'all' && 'in' in f) q = q.in(f.in[0], f.in[1]);
    const { data, error } = await q.order('id').range(from, from + page - 1);
    if (error) throw error;
    out.push(...((data || []) as Row[]));
    if (!data || data.length < page) break;
  }
  return out;
}

function upsertBy<T extends { id: string }>(arr: T[], x: T) {
  const i = arr.findIndex((y) => y.id === x.id);
  if (i >= 0) arr[i] = x;
  else arr.push(x);
}
function applyRow(d: DB, t: Table, r: Row) {
  switch (t) {
    case 'units':
      upsertBy(d.units, rowToUnit(r));
      break;
    case 'students':
      upsertBy(d.students, rowToStudent(r));
      break;
    case 'vocabulary':
      upsertBy(d.words, rowToWord(r));
      break;
    case 'student_word_progress':
      (d.stats[String(r.student_id)] ||= {})[String(r.vocab_id)] = rowToProgress(r);
      break;
    case 'assignments': {
      const { a, run } = rowToAssignment(r);
      upsertBy(d.assignments, a);
      if (run) d.runs[a.id] = run;
      else delete d.runs[a.id];
      break;
    }
  }
}
function removeRow(d: DB, t: Table, id: string) {
  switch (t) {
    case 'units':
      d.units = d.units.filter((x) => x.id !== id);
      d.words = d.words.filter((w) => w.unitId !== id);
      break;
    case 'students':
      d.students = d.students.filter((x) => x.id !== id);
      d.assignments = d.assignments.filter((a) => a.studentId !== id);
      d.words = d.words.filter((w) => w.ownerStudentId !== id);
      delete d.stats[id];
      break;
    case 'vocabulary':
      d.words = d.words.filter((x) => x.id !== id);
      break;
    case 'student_word_progress': {
      const i = id.indexOf(':');
      if (d.stats[id.slice(0, i)]) delete d.stats[id.slice(0, i)][id.slice(i + 1)];
      break;
    }
    case 'assignments':
      d.assignments = d.assignments.filter((x) => x.id !== id);
      delete d.runs[id];
      break;
  }
}

/** current local value of a row, as a Row */
function localRow(d: DB, t: Table, id: string): Row | null {
  switch (t) {
    case 'units': {
      const u = d.units.find((x) => x.id === id);
      return u ? unitRow(u) : null;
    }
    case 'students': {
      const s = d.students.find((x) => x.id === id);
      return s ? studentRow(s) : null;
    }
    case 'vocabulary': {
      const w = d.words.find((x) => x.id === id);
      return w ? wordRow(w) : null;
    }
    case 'student_word_progress': {
      const i = id.indexOf(':');
      const st = d.stats[id.slice(0, i)]?.[id.slice(i + 1)];
      return st ? progressRow(id.slice(0, i), id.slice(i + 1), st) : null;
    }
    case 'assignments': {
      const a = d.assignments.find((x) => x.id === id);
      return a ? assignmentRow(a, d.runs[id]) : null;
    }
  }
}

/**
 * Merge rules shared by hydrate & Realtime. Per clock: newer wins, equal = same data, older is ignored;
 * a pending local edit always wins (it is about to overwrite the server). Returns the row to apply, or null.
 */
function supersede(t: Table, incoming: Row) {
  const op = outbox[t].ops[incoming.id];
  if (!op) return;
  const r = Number(incoming.rev || 0);
  const sr = Number(incoming.session_rev || 0);
  if (op.kind === 'insert') {
    if (r >= Number(op.row.rev || 0)) delete outbox[t].ops[incoming.id]; // our insert already landed (or a newer one did)
    return;
  }
  const strip = (cols: string[]) => {
    for (const c of cols) delete op.row[c];
  };
  if (op.row.rev !== undefined && r > Number(op.row.rev)) {
    strip(Object.keys(op.row).filter((c) => c !== 'id' && !isStudentCol(c) && c !== 'session_rev'));
  }
  if (t === 'assignments' && op.row.session_rev !== undefined && sr > Number(op.row.session_rev)) {
    strip([...STUDENT_COLS, 'session_rev']);
  }
  if (Object.keys(op.row).length <= 1) delete outbox[t].ops[incoming.id];
}

function mergeIncoming(t: Table, incoming: Row, current: Row | null): Row | null {
  observe(incoming.rev);
  observe(incoming.session_rev);
  supersede(t, incoming);
  const pending = outbox[t].ops[incoming.id];
  const r = Number(incoming.rev || 0);
  if (t !== 'assignments') {
    const k = kRev(t, incoming.id);
    if (current && (pending || r < (known.get(k) || 0))) return null;
    known.set(k, Math.max(known.get(k) || 0, r));
    return incoming;
  }
  // assignments: teacher-owned columns (rev) and student-owned columns (session_rev) merge independently
  if (!current) {
    known.set(kRev(t, incoming.id), r);
    known.set(kSes(incoming.id), Number(incoming.session_rev || 0));
    return incoming;
  }
  const out: Row = { ...current };
  let changed = false;
  const sr = Number(incoming.session_rev || 0);
  const teacherPending = !!pending && pending.row.rev !== undefined;
  const studentPending = !!pending && pending.row.session_rev !== undefined;
  if (!teacherPending && r >= (known.get(kRev(t, incoming.id)) || 0)) {
    for (const [c, v] of Object.entries(incoming)) if (!isStudentCol(c)) out[c] = v;
    known.set(kRev(t, incoming.id), r);
    changed = true;
  }
  if (!studentPending && sr >= (known.get(kSes(incoming.id)) || 0)) {
    for (const c of STUDENT_COLS) if (c in incoming) out[c] = incoming[c];
    known.set(kSes(incoming.id), sr);
    changed = true;
  }
  return changed ? out : null;
}

export async function refreshFromServer(): Promise<void> {
  if (!supabase || !scope) return; // no data scope (role screen / join page) → never replace the cache with nothing
  const startedAt = Date.now();
  const myRun = scopeRun;
  let sid: string | null = null;
  let rows: Record<Table, Row[]>;
  if (scope?.kind === 'student' && scope.as === 'student' && !(await sbActive().auth.getSession()).data.session) {
    // this device has no (anonymous) identity linked to a student → nothing is readable; the page offers /join
    rows = { units: [], students: [], vocabulary: [], student_word_progress: [], assignments: [] };
  } else if (scope?.kind === 'student') {
    // a student device downloads only its own data (not other students' private links or progress)
    const me = await fetchAll('students', { eq: ['slug', scope.slug] });
    sid = me[0]?.id ?? null;
    const [units, vocabulary, progress, assignments] = sid
      ? await Promise.all([
          fetchAll('units'),
          fetchAll('vocabulary', { or: `custom_student_id.is.null,custom_student_id.eq.${sid}` }),
          fetchAll('student_word_progress', { eq: ['student_id', sid] }),
          fetchAll('assignments', { eq: ['student_id', sid] }),
        ])
      : [[], [], [], []];
    rows = { units, students: me, vocabulary, student_word_progress: progress, assignments };
  } else if (scope?.kind === 'teacher') {
    // a teacher downloads the shared library + their own class only
    const tid = scope.teacherId;
    const [units, students, assignments] = await Promise.all([
      fetchAll('units', { or: `teacher_id.is.null,teacher_id.eq.${tid}` }),
      fetchAll('students', { eq: ['teacher_id', tid] }),
      fetchAll('assignments', { eq: ['teacher_id', tid] }),
    ]);
    const ids = students.map((r) => r.id);
    const inList = ids.length ? `(${ids.map((x) => `"${x}"`).join(',')})` : '';
    const [vocabulary, progress] = await Promise.all([
      fetchAll('vocabulary', { or: ids.length ? `custom_student_id.is.null,custom_student_id.in.${inList}` : 'custom_student_id.is.null' }),
      ids.length ? fetchAll('student_word_progress', { in: ['student_id', ids] }) : Promise.resolve([] as Row[]),
    ]);
    rows = { units, students, vocabulary, student_word_progress: progress, assignments };
    myStudentIds = new Set(ids);
  } else {
    rows = { units: [], students: [], vocabulary: [], student_word_progress: [], assignments: [] };
  }
  if (myRun !== scopeRun) return; // route changed while fetching → a newer refresh owns the store
  scopedStudentId = sid;

  const local = getDB(); // read AFTER the network round-trip: includes edits made meanwhile
  const next: DB = emptyDB(local.settings);
  for (const t of TABLES) {
    for (const r of rows[t]) {
      const cur = localRow(local, t, r.id);
      const merged = mergeIncoming(t, r, cur);
      applyRow(next, t, merged ?? cur ?? r);
    }
  }
  // overlay unsent edits: creations always; patches only onto rows that still exist on the server
  for (const t of TABLES) {
    for (const op of Object.values(outbox[t].ops)) {
      if (op.kind === 'insert') {
        applyRow(next, t, op.row);
        continue;
      }
      const base = localRow(next, t, op.row.id);
      // not in this snapshot: deleted on the server OR simply outside the current scope (another class/student).
      // Keep the op — a PATCH can never resurrect a deleted row (UPDATE affects 0 rows) and in-scope edits are not lost.
      if (!base) continue;
      applyRow(next, t, { ...base, ...op.row });
    }
    for (const id of outbox[t].del) removeRow(next, t, id);
  }
  for (const [k, v] of Object.entries(local.runs)) if (k.startsWith('practice:')) next.runs[k] = v; // device-local
  const byCreated = <T extends { createdAt: number }>(a: T, b: T) => a.createdAt - b.createdAt;
  next.units.sort(byCreated);
  next.students.sort(byCreated);
  next.words.sort(byCreated);
  next.assignments.sort(byCreated);
  replaceDB(next, { push: false });
  saveOutbox();
  lastRefreshAt = startedAt;
  // the student may have appeared on the server only now (e.g. just joined) → (re)subscribe with the right id
  if (status.phase === 'ready') subscribeRealtime();
  const empty = scope?.kind !== 'student' && rows.units.length + rows.students.length + rows.vocabulary.length === 0 && pendingCount() === 0;
  setStatus({ remoteEmpty: empty, lastSyncedAt: Date.now() });
}

// ───────────────────────── Realtime ─────────────────────────

let channel: RealtimeChannel | null = null;
let channelKey = '';

function handleChange(t: Table, payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
  if (payload.eventType === 'DELETE') {
    const id = (payload.old as { id?: string })?.id;
    if (!id || localDeletes.has(kRev(t, id))) return; // unknown id, or echo of our own delete
    delete outbox[t].ops[id];
    applyRemote((d) => removeRow(d as DB, t, id));
    return;
  }
  const incoming = payload.new as Row;
  if (!incoming?.id) return;
  if (localDeletes.has(kRev(t, incoming.id)) || outbox[t].del.includes(incoming.id)) return; // we deleted it
  // teacher devices ignore other classes
  if (scope?.kind === 'teacher') {
    const tid = scope.teacherId;
    if ((t === 'students' || t === 'assignments') && incoming.teacher_id !== tid) return;
    if (t === 'units' && incoming.teacher_id && incoming.teacher_id !== tid) return;
    if (t === 'student_word_progress' && !myStudentIds.has(String(incoming.student_id))) return;
    if (t === 'vocabulary' && incoming.custom_student_id && !myStudentIds.has(String(incoming.custom_student_id))) return;
    if (t === 'students') myStudentIds.add(incoming.id);
  }
  // student devices ignore other students' personal words
  if (t === 'vocabulary' && scope?.kind === 'student' && incoming.custom_student_id && incoming.custom_student_id !== scopedStudentId) return;
  // Realtime strips large columns from >1 MB rows: never apply a truncated row — refetch instead
  if (t === 'assignments' && !('title' in incoming)) {
    void refreshFromServer().catch(() => undefined);
    return;
  }
  const merged = mergeIncoming(t, incoming, localRow(getDB(), t, incoming.id));
  if (!merged) return;
  applyRemote((d) => applyRow(d as DB, t, merged));
  if (t === 'students' || t === 'units' || t === 'vocabulary') setStatus({ remoteEmpty: false });
}

let channelClient: ReturnType<typeof clientFor> | null = null;
function subscribeRealtime() {
  const sb = sbActive();
  const key = !scope ? '' : scope.kind === 'teacher' ? `teacher:${scope.teacherId}` : `student:${scopedStudentId}`;
  if (key === channelKey && channel && channelClient === sb) return;
  if (channel && channelClient) void channelClient.removeChannel(channel);
  channelClient = sb;
  channel = null;
  channelKey = key;
  if (!scope || (scope.kind === 'student' && !scopedStudentId)) {
    setStatus({ realtime: 'off' });
    return;
  }
  setStatus({ realtime: 'connecting' });
  const name = scope.kind === 'teacher' ? `teacher-dashboard:${scope.teacherId}` : `student-assignments:${scopedStudentId}`;
  const ch = sb.channel(name, { config: { postgres_changes_options: { wait: true } } });
  const on = (t: Table, event: '*' | 'DELETE' = '*', filter?: string) =>
    ch.on(
      'postgres_changes',
      { event, schema: 'public', table: t, ...(filter ? { filter } : {}) } as never,
      (p: RealtimePostgresChangesPayload<Record<string, unknown>>) => handleChange(t, p),
    );
  if (scope.kind === 'teacher') {
    const tid = scope.teacherId;
    on('students', '*', `teacher_id=eq.${tid}`); // a student joins with the class code → appears instantly
    on('assignments', '*', `teacher_id=eq.${tid}`); // Accept / Mastery Loop / 100 % completion
    on('student_word_progress'); // filtered client-side to this class
    on('vocabulary');
    on('units');
    on('students', 'DELETE');
    on('assignments', 'DELETE');
  } else {
    const sid = scopedStudentId!;
    on('assignments', '*', `student_id=eq.${sid}`); // new assignment (INSERT) + progress (UPDATE)
    on('student_word_progress', '*', `student_id=eq.${sid}`);
    on('students', '*', `id=eq.${sid}`);
    on('vocabulary');
    on('units');
    // DELETE events are never filtered server-side → listen unfiltered (unknown ids are no-ops)
    on('assignments', 'DELETE');
    on('student_word_progress', 'DELETE');
    on('students', 'DELETE');
  }
  ch.subscribe((st) => {
    if (ch !== channel) return;
    if (st === 'SUBSCRIBED') {
      setStatus({ realtime: 'live' });
      // always reconcile: anything that changed between our snapshot and the subscription becoming active
      void refreshFromServer().catch(() => undefined);
    } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') setStatus({ realtime: 'error' });
    else if (st === 'CLOSED') setStatus({ realtime: 'off' });
  });
  channel = ch;
}

// ───────────────────────── Lifecycle ─────────────────────────

let started = false;
let connectAttempt = 0;
let scopeRun = 0;
let scopeKey: string | null = null;

/** Start the sync engine (outbox, flush, listeners) without loading any scope — e.g. on the /join page. */
export function startSyncEngine() {
  ensureStarted();
}

function ensureStarted() {
  if (started || !supabase) return;
  started = true;
  outbox = readOutbox(OUTBOX_KEY) || blank();
  adoptOrphans();
  heartbeat();
  window.setInterval(() => {
    heartbeat();
    if (adoptOrphans()) {
      saveOutbox();
      void flushNow().then(() => refreshFromServer().catch(() => undefined));
    }
  }, 5000);
  onLocalChange(onLocal);
  window.addEventListener('online', () => scheduleFlush(50));
  const flushOnLeave = () => {
    setKeepaliveFetch(true);
    void flushNow().finally(() => setKeepaliveFetch(false));
  };
  // on reload/close, mark this tab's heartbeat dead so the next load reuses (not duplicates) its outbox
  window.addEventListener('pagehide', () => {
    try {
      localStorage.setItem(OUTBOX_KEY + HB_SUFFIX, '0');
    } catch {
      /* ignore */
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnLeave();
    else if (status.phase === 'ready' && Date.now() - lastRefreshAt > 30000) void refreshFromServer().catch(() => undefined);
  });
  window.addEventListener('pagehide', flushOnLeave);
  setStatus({ pending: pendingCount() });
}

async function connect(run: number) {
  setStatus({ phase: 'connecting' });
  try {
    await refreshFromServer();
    if (run !== scopeRun) return;
    connectAttempt = 0;
    setStatus({ phase: 'ready', error: undefined });
    subscribeRealtime();
    if (pendingCount()) void flushNow();
  } catch (e) {
    if (run !== scopeRun) return;
    connectAttempt++;
    const wait = Math.min(60000, 3000 * 2 ** (connectAttempt - 1));
    setStatus({ phase: 'error', error: `Không kết nối được Supabase: ${describe(e)} (tự thử lại sau ${Math.round(wait / 1000)} giây)` });
    window.setTimeout(() => {
      if (run === scopeRun) void connect(run);
    }, wait);
  }
}

/** Called by App on every route change: teacher view ↔ a student's private link. */
export function setSyncScope(next: SyncScope) {
  if (!supabase) return;
  ensureStarted();
  const key = !next ? '' : next.kind === 'teacher' ? `teacher:${next.teacherId}` : `student:${next.slug}:${next.as}`;
  if (key === scopeKey) return;
  scopeKey = key;
  scope = next;
  activeRole = !next ? activeRole : next.kind === 'teacher' ? 'teacher' : next.as;
  if (!next) {
    // no data scope (role screen / join page): drop Realtime, keep the engine running
    ++scopeRun;
    subscribeRealtime();
    setStatus({ phase: 'ready', error: undefined });
    return;
  }
  void connect(++scopeRun);
}

export function retryConnect() {
  connectAttempt = 0;
  void connect(++scopeRun);
}

/** 1-Click Seed: push the bundled sample data (grades 7–9, units + grammar, 3 student profiles). Never deletes. */
export async function seedCloud(): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Chưa cấu hình Supabase' };
  setStatus({ seeding: true });
  try {
    const local = getDB();
    const seeded = buildSeed();
    const keep = <T extends { id: string }>(mine: T[], theirs: T[]) => [...mine.filter((x) => !theirs.some((y) => y.id === x.id)), ...theirs];
    const merged: DB = {
      ...local,
      units: keep(local.units, seeded.units),
      students: keep(local.students, seeded.students),
      words: keep(local.words, seeded.words),
      assignments: keep(local.assignments, seeded.assignments),
      stats: { ...local.stats, ...seeded.stats },
    };
    replaceDB(merged, { push: true });
    await flushNow();
    if (pendingCount()) throw new Error(status.error || 'Một số dòng chưa được lưu');
    setStatus({ remoteEmpty: false, seeding: false });
    return { ok: true };
  } catch (e) {
    setStatus({ seeding: false });
    return { ok: false, error: describe(e) };
  }
}
