export const uid = (prefix = '') =>
  prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

/** Remove Vietnamese diacritics → ascii slug */
export function slugify(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'hoc-sinh';
}

/** Fold Vietnamese diacritics for search (keeps letters) */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

/** Normalise an English answer: trim, collapse spaces, lowercase, unify apostrophes/hyphen spacing */
export function normalizeAnswer(s: string): string {
  return s
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[‐-―]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeMeaning(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function shuffle<T>(arr: T[], rnd: () => number = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function unique<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

/** Letter hint: "p _ _ _ _ _ _" + count of letters (spaces in phrases preserved as wide gaps) */
export function letterHint(word: string, reveal = 1): { pattern: string; letters: number } {
  const w = word.trim();
  let shown = 0;
  let letters = 0;
  const parts: string[] = [];
  for (const ch of w) {
    if (ch === ' ') {
      parts.push(' ');
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      letters++;
      if (shown < reveal) {
        parts.push(ch.toLowerCase());
        shown++;
      } else parts.push('_');
    } else {
      // punctuation such as ' or - is shown as-is
      parts.push(ch);
    }
  }
  return { pattern: parts.join(' ').replace(/   /g, '   '), letters };
}

const BLANK = '_______';

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build a cloze sentence by blanking the target (and simple inflections). */
export function makeCloze(example: string, word: string): string {
  if (!example) return '';
  if (example.includes('___')) return example.replace(/_{3,}/g, BLANK);
  const w = word.trim();
  const tokens = w.split(/\s+/).map(escapeRe);
  // allow simple inflection on last token (s, es, ed, d, ing, ies)
  const last = tokens.pop()!;
  const base = last.replace(/e$/, '').replace(/y$/, '');
  const lastRe = `(?:${last}|${base}(?:s|es|ed|d|ing|ies|ied|e)?)`;
  const re = new RegExp(`\\b${[...tokens, lastRe].join('\\s+')}\\b`, 'i');
  if (re.test(example)) return example.replace(re, BLANK);
  return '';
}

export const BLANK_TOKEN = BLANK;

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m >= 60) return `${Math.floor(m / 60)} giờ ${m % 60} phút`;
  if (m === 0) return `${r} giây`;
  return `${m} phút ${r.toString().padStart(2, '0')} giây`;
}

export function fmtDateTime(t?: number): string {
  if (!t) return '—';
  const d = new Date(t);
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function timeAgo(t: number): string {
  const diff = Date.now() - t;
  const m = Math.round(diff / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} giờ trước`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} ngày trước`;
  return new Date(t).toLocaleDateString('vi-VN');
}

export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

/** Deterministic PRNG for reproducible plans */
export function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** YYYY-MM-DD in the device's local time zone (for daily streaks). */
export function localDate(t: number = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Streak still alive today? (studied today or yesterday) */
export function liveStreak(days: number, last: string | null): number {
  if (!last || !days) return 0;
  return last === localDate() || last === localDate(Date.now() - 86400000) ? days : 0;
}
