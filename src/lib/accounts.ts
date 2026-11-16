/**
 * Teacher accounts, class codes and the student "join class" flow.
 *
 *  • Local Demo: accounts live in the device DB (password = sha256, never exported).
 *  • Supabase: accounts live in `teachers` + `teacher_secrets` (bcrypt) and are only reached through
 *    SECURITY DEFINER RPCs (schema.sql) — the password hash never leaves Postgres.
 *  • The signed-in role is remembered per device (localStorage) until "Đổi tài khoản".
 */
import { useSyncExternalStore } from 'react';
import { supabase, teacherClient, studentClient } from './supabase';
import { applyRemote, getDB, update } from './store';
import { flushNow } from './sync';
import { createStudent } from './actions';
import type { Student, Teacher } from './types';
import { fold, slugify, uid } from './utils';
import { DEMO_TEACHER, STUDENT_COLORS } from './seed';

// ───────────────────────── Session (remembered on this device) ─────────────────────────

export type TeacherSession = { role: 'teacher'; teacher: Pick<Teacher, 'id' | 'name' | 'username' | 'code'> };
export type StudentSession = { role: 'student'; studentId: string; slug: string; name: string; teacherName: string; teacherCode: string };
export type Session = TeacherSession | StudentSession | null;

/**
 * Both roles are remembered independently on this device, so a teacher testing the student flow in another
 * tab is not signed out. `last` decides where "/" goes.
 */
interface Sessions {
  teacher: TeacherSession | null;
  student: StudentSession | null;
  last: 'teacher' | 'student' | null;
}
const SESSION_KEY = 'inkwell.sessions.v2';
const EMPTY: Sessions = { teacher: null, student: null, last: null };
function readSessions(): Sessions {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const v = raw ? { ...EMPTY, ...(JSON.parse(raw) as Sessions) } : EMPTY;
    if (v.teacher?.teacher.id === 'gv-thayhuy') v.teacher = { ...v.teacher, teacher: { ...v.teacher.teacher, id: '0a1b2c3d-0000-4000-8000-0000000000a1' } };
    return v;
  } catch {
    return EMPTY;
  }
}
let sessions: Sessions = readSessions();
const listeners = new Set<() => void>();
function writeSessions(next: Sessions) {
  sessions = next;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  } catch {
    /* private mode — lasts for this tab only */
  }
  listeners.forEach((l) => l());
}
function setSession(s: TeacherSession | StudentSession) {
  writeSessions(s.role === 'teacher' ? { ...sessions, teacher: s, last: 'teacher' } : { ...sessions, student: s, last: 'student' });
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === SESSION_KEY) {
      const had = !!sessions.teacher;
      sessions = readSessions();
      // signed out in another tab → don't let this tab's Local Demo auto-entry sign straight back in
      if (had && !sessions.teacher) teacherLeftThisPage = true;
      listeners.forEach((l) => l());
    }
  });
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getSessions = () => sessions;
export function useSessions(): Sessions {
  return useSyncExternalStore(subscribe, getSessions, getSessions);
}
/** The most recently used role on this device. */
export function getSession(): Session {
  return sessions.last ? sessions[sessions.last] : null;
}
export function useSession(): Session {
  const s = useSessions();
  return s.last ? s[s.last] : null;
}
export function getTeacherSession(): TeacherSession | null {
  return sessions.teacher;
}
/** "Đổi tài khoản": forget the remembered accounts on this device (data is not touched). */
let teacherLeftThisPage = false;
/** true after the teacher signed out in this page — Local Demo then stops auto-entering as the demo teacher */
export const teacherSignedOutHere = () => teacherLeftThisPage;

export function signOut(role?: 'teacher' | 'student') {
  if (!role || role === 'teacher') teacherLeftThisPage = true;
  // end the Supabase Auth session too (teacher: email login; student: this device's anonymous identity)
  // push pending edits with the still-valid session first, then end the Supabase Auth session
  const end = (c: typeof teacherClient) => void flushNow().finally(() => c?.auth.signOut().catch(() => undefined));
  if (!role || role === 'teacher') end(teacherClient);
  if (!role || role === 'student') end(studentClient);
  if (!role) writeSessions(EMPTY);
  else writeSessions({ ...sessions, [role]: null, last: sessions.last === role ? null : sessions.last });
}

// ───────────────────────── Validation & helpers ─────────────────────────

export const normalizeCode = (c: string) => c.trim().toUpperCase().replace(/\s+/g, '');
export const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
export const normalizeLogin = (u: string) => u.trim().toLowerCase();
export const joinLink = (code: string) => `${window.location.origin}/join/${encodeURIComponent(code)}`;

export class AccountError extends Error {}

const MESSAGES: Record<string, string> = {
  NOT_SIGNED_IN: 'Phiên đăng nhập đã hết — hãy đăng nhập lại.',
  CLASS_NOT_FOUND: 'Không tìm thấy lớp với mã này.',
  STUDENT_NOT_IN_CLASS: 'Không tìm thấy hồ sơ này trong lớp.',
  GRADE_INVALID: 'Khối/Lớp không hợp lệ.',
  USERNAME_TAKEN: 'Tên đăng nhập / email này đã có người dùng.',
  CODE_TAKEN: 'Mã giáo viên này đã có người dùng — hãy chọn mã khác.',
  CODE_INVALID: 'Mã chỉ gồm chữ, số và dấu "-" (3–20 ký tự), ví dụ THAYHUY hoặc GV-6829.',
  PASSWORD_TOO_SHORT: 'Mật khẩu cần ít nhất 6 ký tự.',
  NAME_REQUIRED: 'Hãy nhập tên giáo viên.',
  WRONG_PASSWORD: 'Mật khẩu không đúng.',
};
function rpcError(e: { message?: string; code?: string } | null): AccountError {
  const m = e?.message || '';
  const key = Object.keys(MESSAGES).find((k) => m.includes(k));
  if (key) return new AccountError(MESSAGES[key]);
  if (/Invalid login credentials/i.test(m)) return new AccountError('Sai tên đăng nhập hoặc mật khẩu.');
  if (/already registered|already been registered|User already exists/i.test(m)) return new AccountError(MESSAGES.USERNAME_TAKEN);
  if (/Anonymous sign-ins are disabled/i.test(m))
    return new AccountError('Supabase chưa bật đăng nhập ẩn danh cho học sinh: Authentication → Sign In / Providers → bật "Allow anonymous sign-ins".');
  if (/Email not confirmed/i.test(m)) return new AccountError('Supabase đang bật "Confirm email" — hãy tắt trong Authentication → Providers → Email.');
  if (/email address .* invalid|Unable to validate email/i.test(m)) return new AccountError('Supabase không chấp nhận email này — hãy dùng email thật để đăng ký.');
  if (/Password should be/i.test(m)) return new AccountError(MESSAGES.PASSWORD_TOO_SHORT);
  if (/rate limit/i.test(m)) return new AccountError('Thao tác quá nhiều lần — đợi ít phút rồi thử lại nhé.');
  if (/function .* does not exist|Could not find the function/i.test(m))
    return new AccountError('Supabase chưa có các hàm tài khoản — hãy chạy lại file supabase/schema.sql.');
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new AccountError('Mất kết nối mạng, thử lại sau nhé.');
  if (e?.code === '23505' || /duplicate key/i.test(m)) return new AccountError('Tên đăng nhập hoặc mã giáo viên đã có người dùng.');
  return new AccountError(m || 'Lỗi không xác định.');
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  // crypto.subtle only exists on https/localhost — fall back to a pure-JS SHA-256 when testing over http://LAN-IP
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return sha256js(bytes);
}

function sha256js(msg: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = msg.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 4, (len * 8) >>> 0);
  dv.setUint32(total - 8, Math.floor((len * 8) / 2 ** 32));
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}
export const __sha256js = sha256js; // exposed for a self-test
const localHash = (username: string, password: string) => sha256(`inkwell:${username}:${password}`);

/** Suggest a free code like GV-6829. */
export async function suggestCode(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const c = `GV-${Math.floor(100000 + Math.random() * 900000)}`; // 6 digits: not practical to enumerate
    if (!(await findTeacherByCode(c))) return c;
  }
  return `GV-${Date.now().toString().slice(-6)}`;
}

function rememberTeacher(t: Teacher | Pick<Teacher, 'id' | 'name' | 'username' | 'code'>) {
  setSession({ role: 'teacher', teacher: { id: t.id, name: t.name, username: t.username, code: t.code } });
}

type TeacherRow = { id: string; name: string; username: string; code: string; created_at: string };
const rowToTeacher = (r: TeacherRow): Teacher => ({ id: r.id, name: r.name, username: r.username, code: r.code, createdAt: Date.parse(r.created_at) || Date.now() });

/** keep the signed-in teacher's public profile in the store (cloud mode keeps only this one) */
function storeTeacher(t: Teacher) {
  update((d) => {
    const i = d.teachers.findIndex((x) => x.id === t.id);
    if (i >= 0) d.teachers[i] = { ...d.teachers[i], ...t, passwordHash: t.passwordHash ?? d.teachers[i].passwordHash };
    else d.teachers.push(t);
  });
}

// ───────────────────────── Teacher: sign up / log in / change code ─────────────────────────

export async function teacherSignUp(input: { name: string; login: string; password: string; code: string }): Promise<Teacher> {
  const name = input.name.trim();
  const username = normalizeLogin(input.login);
  const code = normalizeCode(input.code);
  if (name.length < 2) throw new AccountError(MESSAGES.NAME_REQUIRED);
  if (username.length < 3) throw new AccountError('Tên đăng nhập cần ít nhất 3 ký tự.');
  if (input.password.length < 6) throw new AccountError(MESSAGES.PASSWORD_TOO_SHORT);
  if (!CODE_RE.test(code)) throw new AccountError(MESSAGES.CODE_INVALID);
  if (teacherClient) {
    // Supabase Auth: username without "@" → internal email (no mail is ever sent; "Confirm email" must be off)
    if (await findTeacherByCode(code)) throw new AccountError(MESSAGES.CODE_TAKEN);
    const { data, error } = await teacherClient.auth.signUp({ email: loginEmail(username), password: input.password, options: { data: { name } } });
    if (error) throw rpcError(error);
    if (!data.session) {
      throw new AccountError('Đã tạo tài khoản nhưng Supabase đang bật "Confirm email". Hãy tắt mục đó (Authentication → Providers → Email) rồi đăng nhập.');
    }
    return finishTeacherLogin(await createProfile(name, username, code));
  }
  const id = uid('gv-');
  const d = getDB();
  if (d.teachers.some((t) => t.username === username)) throw new AccountError(MESSAGES.USERNAME_TAKEN);
  if (d.teachers.some((t) => t.code === code)) throw new AccountError(MESSAGES.CODE_TAKEN);
  const t: Teacher = { id, name, username, code, createdAt: Date.now(), passwordHash: await localHash(username, input.password) };
  storeTeacher(t);
  rememberTeacher(t);
  return t;
}

/**
 * Local Demo only: skip the teacher login screen and enter as the demo teacher (Thầy Huy · THAYHUY).
 * Does nothing in Supabase mode, where a real login is required.
 */
export function enterLocalDemoTeacher(): boolean {
  if (teacherClient) return false;
  teacherLeftThisPage = false;
  const t = getDB().teachers.find((x) => x.id === DEMO_TEACHER.id) ?? DEMO_TEACHER;
  if (!getDB().teachers.some((x) => x.id === t.id)) storeTeacher(t);
  rememberTeacher(t);
  return true;
}

export async function teacherLogIn(login: string, password: string): Promise<Teacher> {
  const username = normalizeLogin(login);
  if (teacherClient) {
    const { data, error } = await teacherClient.auth.signInWithPassword({ email: loginEmail(username), password });
    if (error) throw rpcError(error);
    let me = await teacherMe();
    // signed up but the profile step never finished (e.g. network) → finish it now
    if (!me) me = await createProfile(String(data.user?.user_metadata?.name || username), username, await suggestCode());
    return finishTeacherLogin(me);
  }
  const t = getDB().teachers.find((x) => x.username === username);
  if (!t || t.passwordHash !== (await localHash(username, password))) throw new AccountError('Sai tên đăng nhập hoặc mật khẩu.');
  rememberTeacher(t);
  return t;
}

export async function changeTeacherCode(teacherId: string, password: string, newCode: string): Promise<string> {
  const code = normalizeCode(newCode);
  if (!CODE_RE.test(code)) throw new AccountError(MESSAGES.CODE_INVALID);
  if (teacherClient) {
    await verifyTeacherPassword(password);
    const { data, error } = await teacherClient.rpc('teacher_update_code', { p_code: code });
    if (error) throw rpcError(error);
    const row = (data as TeacherRow[] | null)?.[0];
    if (!row) throw new AccountError('Không đổi được mã.');
    storeTeacher(rowToTeacher(row));
  } else {
    const d = getDB();
    const t = d.teachers.find((x) => x.id === teacherId);
    if (!t || t.passwordHash !== (await localHash(t.username, password))) throw new AccountError(MESSAGES.WRONG_PASSWORD);
    if (d.teachers.some((x) => x.code === code && x.id !== teacherId)) throw new AccountError(MESSAGES.CODE_TAKEN);
    update((dd) => {
      const tt = dd.teachers.find((x) => x.id === teacherId);
      if (tt) tt.code = code;
    });
  }
  const s = sessions.teacher;
  if (s && s.teacher.id === teacherId) setSession({ role: 'teacher', teacher: { ...s.teacher, code } });
  return code;
}

// ───────────────────────── Student: join a class by teacher code ─────────────────────────

export interface ClassInfo {
  id: string;
  name: string;
  code: string;
}
export interface RosterEntry {
  id: string;
  name: string;
  grade: number;
}

/** Look up a class code (case-insensitive). */
export async function findTeacherByCode(raw: string): Promise<ClassInfo | null> {
  const code = normalizeCode(raw);
  if (!code) return null;
  if (supabase) {
    const { data, error } = await studentClient!.rpc('find_teacher_by_code', { p_code: code });
    if (error) throw rpcError(error);
    return ((data as ClassInfo[] | null) || [])[0] || null;
  }
  const t = getDB().teachers.find((x) => x.code === code);
  return t ? { id: t.id, name: t.name, code: t.code } : null;
}

/** Students already in the class — lets a returning student pick their own profile on a new device. */
export async function classRoster(cls: ClassInfo): Promise<RosterEntry[]> {
  if (supabase) {
    const { data, error } = await studentClient!.rpc('class_roster', { p_code: cls.code });
    if (error) throw rpcError(error);
    return (data as RosterEntry[] | null) || [];
  }
  return getDB()
    .students.filter((s) => s.teacherId === cls.id)
    .map((s) => ({ id: s.id, name: s.name, grade: s.grade }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/** Returning student picks their name → resolve their private link (only if they belong to this class). */
export async function enterExistingStudent(cls: ClassInfo, studentId: string): Promise<{ id: string; slug: string; name: string }> {
  let found: { id: string; slug: string; name: string } | undefined;
  if (studentClient) {
    // link this device's anonymous identity to the existing profile (only if it is in this class)
    await ensureStudentAuth();
    const { data, error } = await studentClient.rpc('student_claim', { p_code: cls.code, p_student_id: studentId });
    if (error) throw rpcError(error);
    const row = ((data as StudentRow[] | null) || [])[0];
    if (row) mirrorStudent(row);
    found = row && { id: row.id, slug: row.slug, name: row.name };
  } else {
    const st = getDB().students.find((s) => s.id === studentId && s.teacherId === cls.id);
    found = st && { id: st.id, slug: st.slug, name: st.name };
  }
  if (!found) throw new AccountError('Không tìm thấy hồ sơ này trong lớp.');
  enterAsStudent(found, cls);
  return found;
}

/** Same person? (case/diacritics/spacing-insensitive) */
export const sameName = (a: string, b: string) => fold(a).replace(/\s+/g, ' ').trim() === fold(b).replace(/\s+/g, ' ').trim();

async function unitIdsForGrade(grade: number, teacherId: string): Promise<string[]> {
  if (supabase) {
    const { data, error } = await supabase.from('units').select('id, teacher_id').eq('grade', grade);
    if (error) return [];
    return ((data as { id: string; teacher_id: string | null }[]) || []).filter((u) => !u.teacher_id || u.teacher_id === teacherId).map((u) => u.id);
  }
  return getDB()
    .units.filter((u) => u.grade === grade && (!u.teacherId || u.teacherId === teacherId))
    .map((u) => u.id);
}

/** Create the student's profile in the class and sign them in on this device. */
export async function joinClass(cls: ClassInfo, name: string, grade: number): Promise<Student> {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length < 2) throw new AccountError('Hãy nhập họ và tên của em.');
  if (studentClient) {
    // the server creates the profile (RLS: students can't insert rows themselves) and links this device to it
    await ensureStudentAuth();
    const id = uid('st');
    const slug = `${slugify(clean)}-${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await studentClient.rpc('student_join', {
      p_code: cls.code, p_id: id, p_slug: slug, p_name: clean, p_grade: grade, p_color: STUDENT_COLORS[Math.floor(Math.random() * STUDENT_COLORS.length)],
    });
    if (error) throw rpcError(error);
    const row = ((data as StudentRow[] | null) || [])[0];
    if (!row) throw new AccountError('Chưa lưu được hồ sơ, thử lại nhé.');
    const st = mirrorStudent(row);
    enterAsStudent(st, cls);
    return st;
  }
  const unitIds = await unitIdsForGrade(grade, cls.id);
  const st = createStudent(clean, grade, { teacherId: cls.id, joinedVia: 'code', unitIds, randomSuffix: true });
  enterAsStudent({ id: st.id, slug: st.slug, name: st.name }, cls);
  return st;
}

/** Returning student picks their existing profile. */
export function enterAsStudent(st: { id: string; slug: string; name: string }, cls: ClassInfo) {
  setSession({ role: 'student', studentId: st.id, slug: st.slug, name: st.name, teacherName: cls.name, teacherCode: cls.code });
}

/** Change password (requires the current one). */
export async function changeTeacherPassword(teacherId: string, oldPw: string, newPw: string): Promise<void> {
  if (newPw.length < 6) throw new AccountError(MESSAGES.PASSWORD_TOO_SHORT);
  if (teacherClient) {
    await verifyTeacherPassword(oldPw);
    const { error } = await teacherClient.auth.updateUser({ password: newPw });
    if (error) throw rpcError(error);
    return;
  }
  const t = getDB().teachers.find((x) => x.id === teacherId);
  if (!t || t.passwordHash !== (await localHash(t.username, oldPw))) throw new AccountError(MESSAGES.WRONG_PASSWORD);
  const h = await localHash(t.username, newPw);
  update((d) => {
    const tt = d.teachers.find((x) => x.id === teacherId);
    if (tt) tt.passwordHash = h;
  });
}

/** Re-validate the remembered teacher (name/code may have changed on another device; account may be gone). */
export async function refreshTeacherSession(): Promise<void> {
  const s = sessions.teacher;
  if (!s || !teacherClient) return;
  const { data: auth, error: authErr } = await teacherClient.auth.getSession();
  if (authErr) return; // offline / refresh failed: keep the remembered login, try again later
  if (!auth.session) {
    signOut('teacher'); // the Supabase Auth session is gone/expired → log in again
    return;
  }
  const { data, error } = await teacherClient.rpc('teacher_me');
  if (error) return; // offline: keep the remembered profile
  const row = (data as { id: string; name: string; username: string; code: string }[] | null)?.[0];
  if (!row) {
    signOut('teacher');
    return;
  }
  if (row.code !== s.teacher.code || row.name !== s.teacher.name) {
    writeSessions({ ...sessions, teacher: { role: 'teacher', teacher: { id: row.id, name: row.name, username: row.username, code: row.code } } });
  }
}

// ───────────────────────── Supabase Auth helpers ─────────────────────────

/** Username without "@" → internal login email (Supabase Auth needs an email; nothing is ever sent to it). */
// Use a domain you own (VITE_AUTH_EMAIL_DOMAIN) so password-recovery mail can never reach a third party.
export const AUTH_EMAIL_DOMAIN = ((import.meta.env.VITE_AUTH_EMAIL_DOMAIN as string | undefined) || 'users.inkwell.app').trim();
const loginEmail = (username: string) => (username.includes('@') ? username : `${username}@${AUTH_EMAIL_DOMAIN}`);

async function teacherMe(): Promise<Teacher | null> {
  const { data, error } = await teacherClient!.rpc('teacher_me');
  if (error) throw rpcError(error);
  const row = (data as TeacherRow[] | null)?.[0];
  return row ? rowToTeacher(row) : null;
}
async function createProfile(name: string, username: string, code: string): Promise<Teacher> {
  const { data, error } = await teacherClient!.rpc('teacher_create_profile', { p_name: name, p_username: username, p_code: code });
  if (error) throw rpcError(error);
  const row = (data as TeacherRow[] | null)?.[0];
  if (!row) throw new AccountError('Không tạo được hồ sơ giáo viên.');
  return rowToTeacher(row);
}
function finishTeacherLogin(t: Teacher): Teacher {
  storeTeacher(t);
  rememberTeacher(t);
  return t;
}
/** Re-check the current password (Supabase Auth) before sensitive changes. */
async function verifyTeacherPassword(password: string) {
  const { data } = await teacherClient!.auth.getUser();
  const email = data.user?.email;
  if (!email) throw new AccountError(MESSAGES.NOT_SIGNED_IN);
  const { error } = await teacherClient!.auth.signInWithPassword({ email, password });
  if (error) throw new AccountError(MESSAGES.WRONG_PASSWORD);
}
/** Each student device gets an anonymous Supabase Auth identity (kept until "Đổi tài khoản"). */
async function ensureStudentAuth() {
  const { data } = await studentClient!.auth.getSession();
  if (data.session) return;
  const { error } = await studentClient!.auth.signInAnonymously();
  if (error) throw rpcError(error);
}

type StudentRow = { id: string; name: string; slug: string; grade: number; assigned_unit_ids: string[]; teacher_id: string; color: string; created_at: string; joined_via: string };
/** keep the student's own profile in the local store right away (the scoped sync then fills the rest) */
function mirrorStudent(r: StudentRow): Student {
  const st: Student = {
    id: r.id, name: r.name, slug: r.slug, grade: r.grade, unitIds: r.assigned_unit_ids || [], color: r.color || '#D97736',
    createdAt: Date.parse(r.created_at) || Date.now(), streakDays: 0, lastStudyDate: null, teacherId: r.teacher_id,
    joinedVia: (r.joined_via as Student['joinedVia']) || 'code',
  };
  applyRemote((d) => {
    const i = d.students.findIndex((x) => x.id === st.id);
    if (i >= 0) d.students[i] = { ...d.students[i], ...st, streakDays: d.students[i].streakDays, lastStudyDate: d.students[i].lastStudyDate };
    else d.students.push(st);
  });
  return st;
}

/**
 * Before opening a student's space in cloud mode: if this device remembers the student but lost its anonymous
 * identity (cleared storage, v0.5 device), sign in anonymously again and re-link via the remembered class code.
 */
export async function ensureStudentLinked(slug: string): Promise<void> {
  const st = sessions.student;
  if (!studentClient || !st || st.slug !== slug) return;
  const { data } = await studentClient.auth.getSession();
  if (data.session) return;
  try {
    await ensureStudentAuth();
    const { error } = await studentClient.rpc('student_claim', { p_code: st.teacherCode, p_student_id: st.studentId });
    if (error) throw error;
  } catch {
    /* class code changed or profile removed → the page shows "vào lớp bằng mã" */
  }
}
