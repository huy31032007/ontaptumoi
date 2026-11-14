/**
 * Vocabulary import & enrichment.
 *   1. .docx → text/tables in the browser (mammoth)
 *   2. Parse lines/tables into word drafts (local heuristics)
 *   3. Enrich: Claude API (structured JSON output) — or the Smart Local Fallback when no key / on error
 */
import type { Pos, Word } from './types';
import { POS_LIST } from './types';
import { COMMON_BY_POS, LOCAL_DICT, VI_REGEX, guessPos } from './localDict';
import { BLANK_TOKEN, makeCloze, normalizeAnswer, normalizeMeaning, shuffle } from './utils';

export interface WordDraft {
  key: string;
  word: string;
  pos: Pos | '';
  ipa: string;
  meaning: string;
  topic: string;
  example: string;
  cloze: string;
  distractors: string[];
  /** fields auto-filled by the local fallback that a teacher should double-check */
  flags?: string[];
}

export const POS_VALUES = POS_LIST.map((p) => p.value) as [Pos, ...Pos[]];

let draftCounter = 0;
export function emptyDraft(partial: Partial<WordDraft> = {}): WordDraft {
  draftCounter++;
  return {
    key: 'd' + draftCounter + '-' + Math.random().toString(36).slice(2, 6),
    word: '',
    pos: '',
    ipa: '',
    meaning: '',
    topic: '',
    example: '',
    cloze: '',
    distractors: [],
    ...partial,
  };
}

// ───────────────────────── DOCX ─────────────────────────

export interface DocxContent {
  html: string;
  text: string;
  lines: string[];
  rows: string[][];
}

export async function readDocx(file: File): Promise<DocxContent> {
  if (!/\.docx$/i.test(file.name)) throw new Error('Vui lòng chọn file .docx (Word 2007 trở lên). File .doc cũ chưa được hỗ trợ.');
  const mammoth = await import('mammoth');
  const arrayBuffer = await file.arrayBuffer();
  const [{ value: html }, { value: text }] = await Promise.all([
    mammoth.convertToHtml({ arrayBuffer }),
    mammoth.extractRawText({ arrayBuffer }),
  ]);
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const rows: string[][] = [];
  doc.querySelectorAll('table tr').forEach((tr) => {
    const cells = Array.from(tr.querySelectorAll('td,th')).map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
    if (cells.some(Boolean)) rows.push(cells);
  });
  const lines: string[] = [];
  doc.querySelectorAll('p, li, h1, h2, h3, h4').forEach((el) => {
    if (el.closest('table')) return;
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) lines.push(t);
  });
  return { html, text: text.normalize('NFC'), lines, rows };
}

/** Convert mammoth HTML to Markdown for the grammar editor. */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild!;
  const inline = (el: Node): string => {
    let out = '';
    el.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) out += n.textContent;
      else if (n instanceof HTMLElement) {
        const inner = inline(n);
        const tag = n.tagName.toLowerCase();
        if (tag === 'strong' || tag === 'b') out += inner.trim() ? `**${inner.trim()}**` : '';
        else if (tag === 'em' || tag === 'i') out += inner.trim() ? `*${inner.trim()}*` : '';
        else if (tag === 'br') out += '  \n';
        else if (tag === 'a') out += `[${inner}](${n.getAttribute('href') || '#'})`;
        else out += inner;
      }
    });
    return out;
  };
  const blocks: string[] = [];
  const walk = (el: Element) => {
    Array.from(el.children).forEach((c) => {
      const tag = c.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) blocks.push('#'.repeat(Number(tag[1])) + ' ' + inline(c).trim());
      else if (tag === 'p') {
        let t = inline(c).trim();
        if (/^[•·▪●◦○■□➢➤✓–-]\s*/.test(t)) t = '- ' + t.replace(/^[•·▪●◦○■□➢➤✓–-]\s*/, '');
        if (t) blocks.push(t);
      } else if (tag === 'ul' || tag === 'ol') {
        const items = Array.from(c.children).map((li, i) => `${tag === 'ol' ? `${i + 1}.` : '-'} ${inline(li).trim()}`);
        blocks.push(items.join('\n'));
      } else if (tag === 'table') {
        const trs = Array.from(c.querySelectorAll('tr'));
        if (!trs.length) return;
        const toRow = (tr: Element) =>
          '| ' + Array.from(tr.querySelectorAll('td,th')).map((td) => inline(td).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()).join(' | ') + ' |';
        const first = toRow(trs[0]);
        const cols = trs[0].querySelectorAll('td,th').length;
        blocks.push([first, '|' + ' --- |'.repeat(cols), ...trs.slice(1).map(toRow)].join('\n'));
      } else walk(c);
    });
  };
  walk(root);
  return blocks.join('\n\n');
}

// ───────────────────────── Local parsing ─────────────────────────

const POS_ALIASES: Record<string, Pos> = {
  n: 'n', noun: 'n', 'danh từ': 'n',
  v: 'v', verb: 'v', 'động từ': 'v', 'phr v': 'phr', 'phr.v': 'phr', 'phrasal verb': 'phr',
  adj: 'adj', a: 'adj', adjective: 'adj', 'tính từ': 'adj',
  adv: 'adv', adverb: 'adv', 'trạng từ': 'adv',
  prep: 'prep', preposition: 'prep', 'giới từ': 'prep',
  phr: 'phr', phrase: 'phr', 'cụm từ': 'phr', idiom: 'phr', exp: 'phr',
  pron: 'pron', conj: 'conj', det: 'det', int: 'int', excl: 'int',
};

export function normalizePos(raw: string): Pos | '' {
  const k = raw.toLowerCase().replace(/[().[\]]/g, '').replace(/\s+/g, ' ').trim();
  if (POS_ALIASES[k]) return POS_ALIASES[k];
  const first = k.split(/[\s,/]/)[0];
  return POS_ALIASES[first] || '';
}

const IPA_RE = /(\/[^/\n]{1,40}\/|\[[^\]\n]{1,40}\])/;
const POS_RE = /\(\s*(n|v|adj|adv|prep|phr\.?\s?v?|phr|pron|conj|det|int|a|noun|verb|adjective|adverb|phrase|exp|idiom)\s*\.?\s*\)|\b(n|v|adj|adv|prep|phr)\.(?=\s)/i;

const HEADER_RE = /^(unit|vocabulary|grammar|lesson|part|exercise|practice|reading|listening|speaking|writing|task|activity|section|stt|no\.?|từ vựng|từ mới|loại từ|phiên âm|nghĩa|ví dụ|ngữ pháp|bài)(\s|:|$)/i;

function stripNumbering(s: string) {
  return s.replace(/^\s*(\d+|[a-z])[.)\-:]\s+/i, '').replace(/^[•\-–*]\s*/, '').trim();
}

export function parseLine(line: string): WordDraft | null {
  let s = stripNumbering(line.normalize('NFC'));
  if (!s || s.length > 220) return null;
  if (HEADER_RE.test(s)) return null;
  let ipa = '';
  const ipaM = s.match(IPA_RE);
  if (ipaM) {
    ipa = ipaM[1].startsWith('[') ? '/' + ipaM[1].slice(1, -1) + '/' : ipaM[1];
    s = s.replace(ipaM[0], ' ');
  }
  let pos: Pos | '' = '';
  const posM = s.match(POS_RE);
  if (posM) {
    pos = normalizePos(posM[1] || posM[2] || '');
    s = s.replace(posM[0], ' ');
  }
  s = s.replace(/\s+/g, ' ').trim();
  let word = '';
  let meaning = '';
  const sep = s.match(/\s*(?::|=|\s[-–—]\s|\t|→|=>)\s*/);
  if (sep && sep.index !== undefined && sep.index > 0) {
    word = s.slice(0, sep.index);
    meaning = s.slice(sep.index + sep[0].length);
  } else {
    const viIdx = s.search(VI_REGEX);
    if (viIdx > 0) {
      // back up to start of the Vietnamese word
      const before = s.slice(0, viIdx);
      const cut = before.lastIndexOf(' ');
      word = s.slice(0, cut > 0 ? cut : viIdx);
      meaning = s.slice(cut > 0 ? cut + 1 : viIdx);
    } else {
      word = s;
    }
  }
  word = word.replace(/[“”"]/g, '').replace(/[,;:.]+$/, '').trim();
  meaning = meaning.replace(/^[,;:\-–\s]+/, '').trim();
  // English word must be mostly latin letters
  if (!word || !/^[a-zA-Z][a-zA-Z' \-.]*$/.test(word) || word.split(' ').length > 5) return null;
  // a bare part-of-speech token ("n", "adj") is not a headword
  if (!meaning && normalizePos(word) && word.length <= 5) return null;
  if (VI_REGEX.test(word)) return null;
  return emptyDraft({ word, pos, ipa, meaning });
}

export function parseRows(rows: string[][]): WordDraft[] {
  const out: WordDraft[] = [];
  for (const cells of rows) {
    const joined = cells.join(' ').toLowerCase();
    if (/(^|\s)(word|vocabulary|từ vựng|từ mới|nghĩa|meaning|stt|no\.)(\s|$)/i.test(joined) && !VI_REGEX.test(cells[1] || '') && cells.length > 1) {
      // header-ish row → skip only if it contains header keywords and not real data
      if (/(word|từ vựng|từ mới|meaning|nghĩa)/i.test(joined) && cells.every((c) => c.length < 25)) continue;
    }
    const d = emptyDraft();
    for (const raw of cells) {
      const c = raw.trim();
      if (!c) continue;
      if (/^\d+\.?$/.test(c)) continue; // numbering column
      if (!d.ipa && IPA_RE.test(c) && c.replace(IPA_RE, '').trim().length < 3) {
        d.ipa = c.match(IPA_RE)![1];
        continue;
      }
      if (!d.pos && normalizePos(c) && c.length <= 14) {
        d.pos = normalizePos(c);
        continue;
      }
      if (!d.word && /^[a-zA-Z][a-zA-Z' \-.()]*$/.test(c) && c.split(' ').length <= 5) {
        const inner = parseLine(c);
        d.word = inner?.word || c;
        if (inner?.pos) d.pos = inner.pos;
        continue;
      }
      if (!d.meaning && VI_REGEX.test(c)) {
        d.meaning = c;
        continue;
      }
      if (!d.example && /[a-zA-Z]/.test(c) && c.split(' ').length >= 4) {
        d.example = c;
        continue;
      }
      if (!d.word) {
        const inner = parseLine(c);
        if (inner) {
          d.word = inner.word;
          d.pos = d.pos || inner.pos;
          d.ipa = d.ipa || inner.ipa;
          d.meaning = d.meaning || inner.meaning;
        }
      }
    }
    if (d.word) out.push(d);
  }
  return out;
}

export function parseDocxContent(c: DocxContent): WordDraft[] {
  const fromRows = parseRows(c.rows);
  const fromLines = assembleLines(c.lines);
  // prefer the richer source; merge unique words
  const seen = new Set<string>();
  const merged: WordDraft[] = [];
  for (const d of [...fromRows, ...fromLines]) {
    const k = normalizeAnswer(d.word);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(d);
  }
  return merged;
}

export function parseFreeText(text: string): WordDraft[] {
  return assembleLines(text.split(/\n+/));
}

/**
 * Turn a stream of lines into drafts. Handles both "one entry per line" and documents where a table was
 * flattened into separate short paragraphs (STT / word / pos / IPA / meaning on consecutive lines).
 */
export function assembleLines(lines: string[]): WordDraft[] {
  const out: WordDraft[] = [];
  let cur: WordDraft | null = null;
  const flush = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const raw of lines) {
    const line = raw.normalize('NFC').trim();
    if (!line) continue;
    const s = stripNumbering(line);
    if (/^\d+[.)]?$/.test(s)) continue; // numbering cell
    if (HEADER_RE.test(s) && s.length < 40) continue;
    if (cur) {
      const c: WordDraft = cur;
      if (!c.pos && s.length <= 14 && normalizePos(s)) {
        c.pos = normalizePos(s);
        continue;
      }
      const ipaOnly = s.match(IPA_RE);
      if (!c.ipa && ipaOnly && ipaOnly[0].length >= s.length - 1) {
        c.ipa = ipaOnly[1].startsWith('[') ? '/' + ipaOnly[1].slice(1, -1) + '/' : ipaOnly[1];
        continue;
      }
      if (!c.meaning && VI_REGEX.test(s) && !/^[a-zA-Z][a-zA-Z' -]*\s*[:=–-]/.test(s) && s.length < 90) {
        c.meaning = s.replace(/^[–\-:=\s]+/, '');
        continue;
      }
      if (!c.example && !VI_REGEX.test(s) && s.split(/\s+/).length >= 4 && /[.!?]$/.test(s)) {
        c.example = s;
        continue;
      }
    }
    const d = parseLine(line);
    if (d) {
      flush();
      cur = d;
    }
  }
  flush();
  return out;
}

// ───────────────────────── Smart Local Fallback ─────────────────────────

interface DictApiResult {
  ipa?: string;
  pos?: Pos;
  example?: string;
}

async function fetchFreeDictionary(word: string, wantPos?: Pos | ''): Promise<DictApiResult | null> {
  if (/\s/.test(word.trim()) && word.trim().split(' ').length > 3) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3500);
  try {
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.trim().toLowerCase())}`, { signal: ctrl.signal });
    if (!r.ok) return null;
    const data = (await r.json()) as Array<{
      phonetic?: string;
      phonetics?: { text?: string }[];
      meanings?: { partOfSpeech?: string; definitions?: { example?: string }[] }[];
    }>;
    const e = data?.[0];
    if (!e) return null;
    const ipa = e.phonetic || e.phonetics?.find((p) => p.text)?.text || '';
    const m = e.meanings?.[0];
    const pos = m?.partOfSpeech ? normalizePos(m.partOfSpeech) : '';
    let example = '';
    // prefer an example from the sense whose part of speech matches what we already know
    const senses = (e.meanings || []).slice().sort((a, b) => {
      const pa = a.partOfSpeech && wantPos && normalizePos(a.partOfSpeech) === wantPos ? 0 : 1;
      const pb = b.partOfSpeech && wantPos && normalizePos(b.partOfSpeech) === wantPos ? 0 : 1;
      return pa - pb;
    });
    for (const mm of senses) {
      if (wantPos && mm.partOfSpeech && normalizePos(mm.partOfSpeech) !== wantPos) continue;
      const ex = mm.definitions?.find((d) => d.example && new RegExp(word.split(' ')[0].slice(0, 4), 'i').test(d.example));
      if (ex?.example) {
        example = ex.example;
        break;
      }
    }
    return { ipa, pos: pos || undefined, example };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function templateExample(word: string, pos: Pos): string {
  const w = word.trim();
  switch (pos) {
    case 'v':
      return `We often ${w} together after school.`;
    case 'adj':
      return `The new library in our town is very ${w}.`;
    case 'adv':
      return `She finished her homework ${w}.`;
    case 'phr':
      return `My friends and I ${w} at the weekend.`;
    case 'prep':
      return `The cat is sleeping ${w} the two boxes.`;
    default:
      return `I learned a lot about the ${w} in class today.`;
  }
}

export function pickDistractors(word: string, pos: Pos, meaning: string, bank: Word[], existing: string[] = []): string[] {
  const k = normalizeAnswer(word);
  const mk = normalizeMeaning(meaning);
  const seen = new Set([k]);
  const out: string[] = [];
  const add = (s: string, m?: string) => {
    const kk = normalizeAnswer(s);
    if (!kk || seen.has(kk) || out.length >= 3) return;
    if (m && mk && normalizeMeaning(m) === mk) return; // synonym guard
    seen.add(kk);
    out.push(s);
  };
  existing.forEach((e) => add(e));
  shuffle(bank.filter((b) => b.pos === pos)).forEach((b) => add(b.word, b.meaning));
  shuffle(COMMON_BY_POS[pos] || COMMON_BY_POS.n).forEach((c) => add(c, LOCAL_DICT.get(c)?.meaning));
  return out;
}

/** Fill every missing field without any network AI. */
export async function enrichLocally(drafts: WordDraft[], bank: Word[], onProgress?: (done: number, total: number) => void): Promise<WordDraft[]> {
  const bankByWord = new Map(bank.map((w) => [normalizeAnswer(w.word), w]));
  const out: WordDraft[] = [];
  let done = 0;
  for (const d0 of drafts) {
    const d: WordDraft = { ...d0, flags: [...(d0.flags || [])] };
    d.word = d.word.replace(/\s+/g, ' ').trim();
    const key = normalizeAnswer(d.word);
    const known = bankByWord.get(key);
    const dict = LOCAL_DICT.get(key);
    if (known) {
      d.pos ||= known.pos;
      d.ipa ||= known.ipa;
      d.meaning ||= known.meaning;
      d.example ||= known.example;
      if (!d.distractors.length) d.distractors = known.distractors.slice(0, 3);
    }
    if (dict) {
      d.pos ||= dict.pos;
      d.ipa ||= dict.ipa;
      d.meaning ||= dict.meaning;
    }
    if (!d.ipa || !d.pos || !d.example) {
      const api = await fetchFreeDictionary(d.word, d.pos);
      if (api) {
        d.ipa ||= api.ipa || '';
        d.pos ||= api.pos || '';
        if (!d.example && api.example) d.example = api.example;
      }
    }
    if (!d.pos) {
      d.pos = guessPos(d.word);
      d.flags!.push('pos');
    }
    if (!d.meaning) d.flags!.push('meaning');
    if (!d.ipa) d.flags!.push('ipa');
    let cloze = d.cloze && d.cloze.includes('___') ? d.cloze : makeCloze(d.example, d.word);
    if (!d.example || !cloze) {
      d.example = templateExample(d.word, d.pos as Pos);
      cloze = makeCloze(d.example, d.word);
      d.flags!.push('example');
    }
    d.cloze = cloze;
    d.distractors = pickDistractors(d.word, d.pos as Pos, d.meaning, bank, d.distractors);
    out.push(d);
    done++;
    onProgress?.(done, drafts.length);
  }
  return out;
}

const loadClaude = () => import('./claude');

export function describeApiError(e: unknown): string {
  const err = e as { status?: number; name?: string; message?: string } | null;
  const status = err?.status;
  if (status === 401) return 'API key không hợp lệ hoặc đã bị thu hồi.';
  if (status === 403) return 'API key không có quyền dùng model này.';
  if (status === 404) return 'Không tìm thấy model — hãy chọn model khác trong Cài đặt.';
  if (status === 429) return 'Đang vượt giới hạn tốc độ của API, vui lòng thử lại sau ít phút.';
  if (status && status >= 500) return `Claude API đang gặp sự cố (${status}), thử lại sau nhé.`;
  if (err?.name === 'APIConnectionError' || err?.name === 'APIConnectionTimeoutError') return 'Không kết nối được tới Claude API (kiểm tra mạng).';
  if (typeof status === 'number') return `Claude API báo lỗi (${status}).`;
  if (e instanceof Error) return e.message;
  return 'Lỗi không xác định.';
}

export async function testApiKey(apiKey: string, model: string): Promise<string> {
  return (await loadClaude()).testApiKey(apiKey, model);
}

export async function extractWithClaude(text: string, apiKey: string, model: string): Promise<WordDraft[]> {
  const raw = await (await loadClaude()).extractWithClaude(text, apiKey, model);
  return raw.map((w) => emptyDraft({ word: w.word, pos: normalizePos(w.pos), meaning: w.meaning }));
}

export interface EnrichResult {
  drafts: WordDraft[];
  source: 'claude' | 'local';
  warning?: string;
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Post-process Claude output so the app's invariants always hold. */
function sanitize(d: WordDraft, bank: Word[]): WordDraft {
  const pos = (POS_VALUES as string[]).includes(d.pos) ? (d.pos as Pos) : guessPos(d.word);
  let cloze = d.cloze?.includes('___') ? d.cloze.replace(/_{3,}/g, BLANK_TOKEN) : '';
  if (!cloze) cloze = makeCloze(d.example, d.word);
  let example = d.example;
  if (!cloze) {
    example = templateExample(d.word, pos);
    cloze = makeCloze(example, d.word);
  }
  const ipa = d.ipa && !d.ipa.startsWith('/') && !d.ipa.startsWith('[') ? `/${d.ipa}/` : d.ipa;
  return {
    ...d,
    pos,
    ipa,
    example,
    cloze,
    distractors: pickDistractors(d.word, pos, d.meaning, bank, d.distractors || []),
  };
}

/** Enrich drafts. Uses Claude when an API key is set; otherwise (or on failure) the Smart Local Fallback. */
export async function enrichWords(
  drafts: WordDraft[],
  opts: { apiKey: string; model: string; bank: Word[]; unitTopic?: string; onProgress?: (done: number, total: number, label: string) => void },
): Promise<EnrichResult> {
  const clean = drafts.filter((d) => d.word.trim());
  if (!clean.length) return { drafts: [], source: 'local' };
  if (opts.apiKey.trim()) {
    try {
      const claude = await loadClaude();
      const client = claude.makeClient(opts.apiKey.trim());
      const parts = chunk(clean, 20);
      const out: WordDraft[] = [];
      for (let i = 0; i < parts.length; i++) {
        opts.onProgress?.(i, parts.length, `Claude đang làm giàu nhóm ${i + 1}/${parts.length}…`);
        const lines = parts[i]
          .map((d, j) => `${j + 1}. word="${d.word}"${d.pos ? ` pos="${d.pos}"` : ''}${d.meaning ? ` meaning="${d.meaning}"` : ''}${d.example ? ` example="${d.example}"` : ''}`)
          .join('\n');
        const payload = `Unit topic: ${opts.unitTopic || 'general'}\nEnrich these ${parts[i].length} vocabulary items. Return them in the same order.\n${lines}`;
        const res = await claude.claudeEnrichChunk(client, opts.model, payload);
        parts[i].forEach((orig, j) => {
          const r = res.words.find((x) => normalizeAnswer(x.word) === normalizeAnswer(orig.word)) || res.words[j];
          if (!r) {
            out.push(orig);
            return;
          }
          out.push(
            sanitize(
              {
                ...orig,
                word: orig.word.trim() || r.word,
                pos: orig.pos || r.pos,
                ipa: orig.ipa || r.ipa,
                meaning: orig.meaning || r.meaning,
                topic: orig.topic || r.topic || opts.unitTopic || '',
                example: orig.example || r.example,
                cloze: orig.example ? '' : r.cloze,
                distractors: r.distractors,
                flags: [],
              },
              opts.bank,
            ),
          );
        });
      }
      opts.onProgress?.(parts.length, parts.length, 'Xong!');
      // anything Claude skipped still gets local treatment
      const fixed = await enrichLocally(out, opts.bank);
      return { drafts: fixed, source: 'claude' };
    } catch (e) {
      const warning = `${describeApiError(e)} Đã tự động chuyển sang Smart Local AI.`;
      const local = await enrichLocally(clean, opts.bank, (d, t) => opts.onProgress?.(d, t, `Smart Local AI ${d}/${t}`));
      return { drafts: local.map((d) => ({ ...d, topic: d.topic || opts.unitTopic || '' })), source: 'local', warning };
    }
  }
  const local = await enrichLocally(clean, opts.bank, (d, t) => opts.onProgress?.(d, t, `Smart Local AI ${d}/${t}`));
  return { drafts: local.map((d) => ({ ...d, topic: d.topic || opts.unitTopic || '' })), source: 'local' };
}

export function draftToWord(d: WordDraft, base: { unitId: string | null; ownerStudentId: string | null; topic: string }, id: string): Word {
  return {
    id,
    unitId: base.unitId,
    ownerStudentId: base.ownerStudentId,
    word: d.word.trim(),
    pos: (d.pos || guessPos(d.word)) as Pos,
    ipa: d.ipa.trim(),
    meaning: d.meaning.trim(),
    topic: d.topic.trim() || base.topic,
    example: d.example.trim(),
    cloze: d.cloze.trim() || makeCloze(d.example, d.word),
    distractors: d.distractors.slice(0, 3),
    createdAt: Date.now(),
  };
}
