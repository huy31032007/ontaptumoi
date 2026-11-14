// ───────────────────────── Core domain types ─────────────────────────

export type Pos = 'n' | 'v' | 'adj' | 'adv' | 'prep' | 'phr' | 'pron' | 'conj' | 'det' | 'int';

export const POS_LIST: { value: Pos; label: string; long: string }[] = [
  { value: 'n', label: 'n', long: 'Danh từ (Noun)' },
  { value: 'v', label: 'v', long: 'Động từ (Verb)' },
  { value: 'adj', label: 'adj', long: 'Tính từ (Adjective)' },
  { value: 'adv', label: 'adv', long: 'Trạng từ (Adverb)' },
  { value: 'prep', label: 'prep', long: 'Giới từ (Preposition)' },
  { value: 'phr', label: 'phr', long: 'Cụm từ (Phrase)' },
  { value: 'pron', label: 'pron', long: 'Đại từ (Pronoun)' },
  { value: 'conj', label: 'conj', long: 'Liên từ (Conjunction)' },
  { value: 'det', label: 'det', long: 'Hạn định từ (Determiner)' },
  { value: 'int', label: 'int', long: 'Thán từ (Interjection)' },
];

export interface Unit {
  id: string;
  grade: number;
  number: number;
  title: string;
  topic?: string;
  description?: string;
  grammar: string; // markdown
  createdAt: number;
  /** owner teacher; null/undefined = shared sample library visible to every teacher */
  teacherId?: string | null;
}

export interface Word {
  id: string;
  /** null for personal words owned by a single student */
  unitId: string | null;
  ownerStudentId: string | null;
  word: string;
  pos: Pos;
  ipa: string;
  meaning: string;
  topic: string;
  /** full example sentence (shown on flashcards) */
  example: string;
  /** example with the target replaced by "_______" (shown in typing) */
  cloze: string;
  /** 3 English distractors of the same POS (quiz) */
  distractors: string[];
  createdAt: number;
}

export interface Student {
  id: string;
  slug: string;
  name: string;
  grade: number;
  unitIds: string[];
  color: string;
  createdAt: number;
  /** consecutive study days (a completed assignment counts as studying) */
  streakDays: number;
  /** YYYY-MM-DD (local) of the last completed assignment */
  lastStudyDate: string | null;
  /** the class (teacher) this student belongs to */
  teacherId: string | null;
  /** how the profile was created: by the teacher, or by the student entering the class code */
  joinedVia?: 'teacher' | 'code';
}

export interface Teacher {
  id: string;
  name: string;
  /** login name or email, lowercase */
  username: string;
  /** class code, uppercase, unique (e.g. THAYHUY, GV-6829) */
  code: string;
  createdAt: number;
  /** Local Demo only: sha256("inkwell:<username>:<password>"). Never stored in Supabase tables readable by clients. */
  passwordHash?: string;
}

export type Mode = 'match' | 'quiz' | 'type';

export const MODE_META: Record<Mode, { label: string; short: string; desc: string }> = {
  match: { label: 'Bảng nối từ', short: 'Nối từ', desc: 'Nối từ tiếng Anh với nghĩa tiếng Việt' },
  quiz: { label: 'Trắc nghiệm', short: 'Quiz', desc: 'Chọn từ đúng trong 4 đáp án' },
  type: { label: 'Viết từ đầy đủ', short: 'Viết từ', desc: 'Gõ lại từ tiếng Anh hoàn chỉnh' },
};

export type AssignmentStatus = 'pending' | 'in_progress' | 'completed';

export interface AssignmentResult {
  totalWords: number;
  firstTryCorrect: number;
  /** wrong attempts per word across the whole run (main + loop) */
  wrongCounts: Record<string, number>;
  /** words missed during the main round (entered the Mastery Loop) */
  firstMissed: string[];
  retryCount: number;
  activeMs: number;
}

export interface Assignment {
  id: string;
  studentId: string;
  teacherId?: string | null;
  title: string;
  kind: 'standard' | 'weak';
  sourceLabel: string;
  /** units the words were drawn from (empty = all / weak words) */
  unitIds?: string[];
  filterStrategy?: 'smart' | 'random' | 'manual' | 'weak';
  wordIds: string[];
  /** ordered list of enabled modes */
  modes: Mode[];
  /** optional per-mode subset of wordIds (teacher customisation) */
  modeWordIds: Partial<Record<Mode, string[]>>;
  status: AssignmentStatus;
  createdAt: number;
  acceptedAt?: number;
  startedAt?: number; // scoring started (after warm-up)
  completedAt?: number;
  result?: AssignmentResult;
  seenByStudent?: boolean;
}

export type WordLevel = 'new' | 'learning' | 'mastered';

export interface WordStat {
  level: WordLevel;
  wrongTotal: number;
  assignmentsDone: number;
  lastAt: number;
}

export interface Settings {
  apiKey: string;
  model: string;
  voice: 'en-US' | 'en-GB';
  autoSpeak: boolean;
  sfx: boolean;
  ambient: { on: boolean; volume: number; mode: AmbientMode };
}

export type AmbientMode = 'piano' | 'rain' | 'library';

export interface ActivityEvent {
  id: string;
  at: number;
  studentId: string;
  text: string;
  kind: 'assigned' | 'accepted' | 'completed' | 'info';
}

// ─────────── Run (exercise session) state — persisted for F5 safety ───────────

export interface RunPlan {
  wordIds: string[];
  modes: Mode[];
  /** per mode: ordered word ids actually asked */
  order: Partial<Record<Mode, string[]>>;
  /** matching pages; each page = list of word ids (targets + distractors) */
  matchPages: string[][];
  /** shuffled right-column order per page */
  matchRight: string[][];
  /** ids in matchPages that are only decoys (not scored) */
  decoys: string[];
  /** quiz options per word: list of english strings (shuffled, includes the answer) */
  quizOptions: Record<string, string[]>;
}

export interface Answered {
  wordId: string;
  mode: Mode;
  correct: boolean;
  given: string;
}

export interface LoopItem {
  wordId: string;
  lap: number;
  stage: 'quiz' | 'type';
}

export type RunPhase = 'warmup' | 'main' | 'interlude' | 'loop' | 'done';

export interface RunState {
  v: 1;
  phase: RunPhase;
  warmupStartedAt: number;
  warmupSeconds: number;
  modeIdx: number;
  itemIdx: number; // index in order[mode] for quiz/type
  matchPage: number;
  matchDone: string[]; // matched ids on current page
  answered: Answered | null;
  missed: Record<string, number>;
  firstMissed: string[];
  queue: LoopItem[];
  retryCount: number;
  loopCleared: string[];
  streak: number;
  bestStreak: number;
  startedAt: number;
  lastActiveAt: number;
  activeMs: number;
  finishedAt?: number;
}
