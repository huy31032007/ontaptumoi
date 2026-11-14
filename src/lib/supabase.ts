import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase client — Graceful Hybrid Mode.
 * Có VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY → chế độ đám mây (PostgreSQL + Realtime).
 * Thiếu một trong hai → `supabase === null` → app chạy Chế độ Local Demo (localStorage).
 */
const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

function looksValid(u: string, k: string) {
  if (!u || !k) return false;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export const supabaseConfigured = looksValid(url, anonKey);

let keepalive = false;
/** While the page is being hidden/closed, requests use `keepalive` so the last answer still reaches the server. */
export function setKeepaliveFetch(on: boolean) {
  keepalive = on;
}
const fetchWithKeepalive: typeof fetch = (input, init) => {
  const body = init?.body;
  // browsers reject keepalive bodies over 64 KB → only use it for small requests
  const small = typeof body !== 'string' || body.length < 60000;
  return fetch(input, keepalive && small ? { ...init, keepalive: true } : init);
};

const makeClient = (storageKey: string) =>
  createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 20 } },
    global: { fetch: fetchWithKeepalive },
  });

/**
 * Two independent auth sessions so a teacher and a student can use the same browser (e.g. testing in two tabs):
 *  • teacher client — Supabase Auth email/password session
 *  • student client — Supabase Auth anonymous session (one per device), linked to a student profile
 */
export const teacherClient: SupabaseClient | null = supabaseConfigured ? makeClient('inkwell-auth-teacher') : null;
export const studentClient: SupabaseClient | null = supabaseConfigured ? makeClient('inkwell-auth-student') : null;
/** truthy when cloud mode is on (kept for `if (supabase)` checks); default client = teacher */
export const supabase: SupabaseClient | null = teacherClient;
export type AuthRole = 'teacher' | 'student';
export const clientFor = (role: AuthRole): SupabaseClient => (role === 'teacher' ? teacherClient : studentClient)!;

/** Short, non-secret identifier for the project (used to namespace the local cache). */
export const supabaseProjectRef = supabaseConfigured ? new URL(url).hostname.split('.')[0] : '';

/** Partially filled .env (one value missing / malformed) — shown as a hint in the banner. */
export const supabaseMisconfigured = !supabaseConfigured && !!(url || anonKey);
