export type PosTag =
  | 'vt.'
  | 'vi.'
  | 'v.'
  | 'n.'
  | 'adj.'
  | 'adv.'
  | 'prep.'
  | 'conj.'
  | 'pron.'
  | 'phrase';

export const ALL_POS_TAGS: readonly PosTag[] = [
  'vt.',
  'vi.',
  'v.',
  'n.',
  'adj.',
  'adv.',
  'prep.',
  'conj.',
  'pron.',
  'phrase',
] as const;

export const POS_DISPLAY_LABELS: Record<PosTag, string> = {
  'vt.': 'vt. 及物动词',
  'vi.': 'vi. 不及物动词',
  'v.': 'v. 动词',
  'n.': 'n. 名词',
  'adj.': 'adj. 形容词',
  'adv.': 'adv. 副词',
  'prep.': 'prep. 介词',
  'conj.': 'conj. 连词',
  'pron.': 'pron. 代词',
  phrase: 'phrase 短语',
};

export type BookStatus = 'new' | 'forgot' | 'fuzzy' | 'known';
export type ReviewRating = 'forgot' | 'fuzzy' | 'known';

export type IeltsTopic =
  | 'environment'
  | 'technology'
  | 'education'
  | 'government'
  | 'health'
  | 'economy'
  | 'society'
  | 'media'
  | 'culture'
  | 'general';

export const ALL_IELTS_TOPICS: readonly IeltsTopic[] = [
  'environment',
  'technology',
  'education',
  'government',
  'health',
  'economy',
  'society',
  'media',
  'culture',
  'general',
] as const;

export const TOPIC_LABELS: Record<IeltsTopic, string> = {
  environment: '环境生态',
  technology: '科技前沿',
  education: '教育学术',
  government: '政府治理',
  health: '医疗健康',
  economy: '经济商业',
  society: '社会民生',
  media: '媒体传播',
  culture: '文化历史',
  general: '学术通用',
};

export const BUILTIN_CHAPTER_TITLES: Record<number, string> = {
  1: '环境与可持续发展',
  2: '科技、数据与创新',
  3: '教育、认知与学术',
  4: '政府、法律与社会',
  5: '医疗、公共卫生与健康',
};

export interface PosMeaning {
  pos: PosTag;
  meaning: string;
  englishDef?: string;
  pattern?: string;
  collocations?: string[];
  example?: string;
}

export interface SrsState {
  reps: number;
  intervalDays: number;
  easeFactor: number;
  dueDate: string; // Local YYYY-MM-DD
  lastReviewedAt?: string;
  lapses: number;
}

export interface WordEntry {
  id: string;
  word: string;
  chapter: number;
  orderInChapter: number;
  isHighFreq: boolean;
  topics: IeltsTopic[];
  pos: PosTag[];
  posMeanings: PosMeaning[];
  phonetics: { uk?: string; us?: string };
  bookStatus: BookStatus;
  inWordbook: boolean;
  srs: SrsState;
  source: 'builtin' | 'import' | 'manual';
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type AiArtifactType =
  | 'word_analysis'
  | 'word_paraphrase'
  | 'chapter_story'
  | 'chapter_news'
  | 'serial_story';

export interface WordDerivative {
  word: string;
  pos: PosTag | string;
  meaning: string;
}

export interface WordCollocationItem {
  phrase: string;
  meaning: string;
  example?: string;
}

export interface WordAnalysisPayload {
  word: string;
  etymology: string;
  memoryTip: string;
  derivatives: WordDerivative[];
  collocations: WordCollocationItem[];
  usageWarning?: string;
  ieltsContext: string;
}

export interface ParaphraseItem {
  word: string;
  pos: PosTag | string;
  band: string;
  meaning: string;
  nuance: string;
  example: string;
}

export interface WordParaphrasePayload {
  word: string;
  pos: PosTag | string;
  basicSynonyms: string[];
  advancedParaphrases: ParaphraseItem[];
  writingUpgrade?: {
    basicSentence: string;
    band8Sentence: string;
  };
}

export interface StoryPassagePayload {
  title: string;
  subtitle?: string;
  level: string;
  chapters: number[];
  targetWords: string[];
  paragraphs: string[];
  translation?: string[];
  summary?: string;
  episodeNumber?: number;
}

export interface AiCacheEntry<T = unknown> {
  id: string;
  type: AiArtifactType;
  targetKey: string;
  version: number;
  isActive: boolean;
  isLocked: boolean;
  origin: 'curated' | 'ai';
  providerLabel?: string;
  payload: T;
  createdAt: string;
}

export type AiProviderType = 'openai_compatible' | 'gemini' | 'ollama';

export interface AiProviderConfig {
  provider: AiProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  label?: string;
  temperature?: number;
  timeoutMs?: number;
}

export type AccentType = 'uk' | 'us';
export type ThemeMode = 'system' | 'light' | 'dark';
export type LayoutMode = 'mobile' | 'wide';
export type AppTab = 'today' | 'chapters' | 'wordbook' | 'studio' | 'settings';

export interface AppSettings {
  key: 'app';
  accent: AccentType;
  theme: ThemeMode;
  layoutMode: LayoutMode;
  dailyNewLimit: number;
  autoPlayAudio: boolean;
  showPhonetics: boolean;
  ai: AiProviderConfig;
  lastBackupAt?: string;
  seedVersion?: number;
}

export type QuizMode = 'cloze' | 'dictation' | 'reverse_def' | 'reverse_paraphrase';

export interface QuizSessionRecord {
  id: string;
  mode: QuizMode;
  chapter?: number;
  totalCount: number;
  correctCount: number;
  wrongWordIds: string[];
  durationSec: number;
  createdAt: string;
}

export type ImportFormat = 'csv' | 'txt' | 'json';

export interface ImportRowIssue {
  line: number;
  raw?: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface ImportPreviewResult {
  format: ImportFormat;
  isOpenDictBackup?: boolean;
  totalRows: number;
  validWords: WordEntry[];
  newCount: number;
  duplicateCount: number;
  chapterRange: [number, number] | null;
  missingPosCount: number;
  issues: ImportRowIssue[];
  aiCacheEntries?: AiCacheEntry[];
  quizSessions?: QuizSessionRecord[];
  importedSettings?: Partial<AppSettings>;
}

export interface ExportBackupPayload {
  schemaVersion: number;
  app: 'OpenDict';
  exportedAt: string;
  includesApiKey: boolean;
  words: WordEntry[];
  aiCache: AiCacheEntry[];
  quizSessions: QuizSessionRecord[];
  settings: AppSettings;
}

export type AudioPlaybackSource = 'online' | 'speech' | 'unavailable';

export interface AudioPlayResult {
  ok: boolean;
  source: AudioPlaybackSource;
  accent: AccentType;
  word: string;
  error?: string;
}

export interface ChapterSummary {
  chapter: number;
  title: string;
  total: number;
  newCount: number;
  forgotCount: number;
  fuzzyCount: number;
  knownCount: number;
  dueCount: number;
  highFreqCount: number;
  masteryPercent: number;
  isCompleted: boolean;
}

export interface TodayQueueResult {
  today: string;
  dueQueue: WordEntry[];
  newChapterQueue: WordEntry[];
  activeChapter: number | null;
  combinedQueue: WordEntry[];
}
