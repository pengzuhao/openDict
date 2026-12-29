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

export type WordFrequency = 'low' | 'medium' | 'high';

export const WORD_FREQUENCY_LABELS: Record<WordFrequency, string> = {
  high: '高频',
  medium: '中频',
  low: '低频',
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

export type ExamSkill = 'listening' | 'reading' | 'writing' | 'speaking';

export const ALL_EXAM_SKILLS: readonly ExamSkill[] = [
  'listening',
  'reading',
  'writing',
  'speaking',
] as const;

export const EXAM_SKILL_LABELS: Record<ExamSkill, string> = {
  listening: '听力',
  reading: '阅读',
  writing: '写作',
  speaking: '口语',
};

export type PackId =
  | 'ielts-core'
  | 'ielts-listening-scenarios'
  | 'ielts-writing-speaking'
  | 'ielts-foundation-cet'
  | 'ielts-academic-75';

export type ActivePackScope = PackId | 'custom' | 'all';

export type InstalledPackStatus =
  | 'bundled'
  | 'hydrating'
  | 'installed'
  | 'downloading'
  | 'error'
  | 'uninstalled'
  | 'missing_from_sync';

export interface PackShardManifest {
  id: string;
  path: string;
  count: number;
  bytes: number;
  compressedBytes?: number;
  sha256: string;
}

export interface PackChapterMeta {
  chapter: number;
  title: string;
  examBoard?: string;
  examSceneTag?: string;
  examSkills?: ExamSkill[];
  wordCount?: number;
}

export interface VocabPackManifestEntry {
  packId: PackId;
  name: string;
  subtitle?: string;
  description: string;
  builtIn: boolean;
  version: string;
  license: string;
  examSkills: ExamSkill[];
  totalCoveredWords: number;
  overlapCount: number;
  uniqueNewWords: number;
  builtinIncludedWords?: number;
  chapterCount: number;
  bytes: number;
  compressedBytes: number;
  chapters?: PackChapterMeta[];
  shards: PackShardManifest[];
}

export interface VocabPacksManifest {
  schemaVersion: number;
  generatedAt: string;
  source?: string;
  packs: VocabPackManifestEntry[];
}

export interface PackShardWord {
  id: string;
  word: string;
  packId: PackId;
  chapter: number;
  orderInChapter: number;
  letterStructure: string;
  phonetics?: { uk?: string; us?: string };
  pos: PosTag[];
  posMeanings: PosMeaning[];
  frequency: WordFrequency;
  isHighFreq?: boolean;
  topics: IeltsTopic[];
  examSkills?: ExamSkill[];
  examSceneTag?: string;
  examBoard?: string;
  collocations?: WordCollocationItem[];
  examples?: WordExampleItem[];
  derivatives?: WordDerivative[];
  aiExplanation?: string;
}

export interface PackShardFile {
  packId: PackId;
  shardId: string;
  words: PackShardWord[];
}

export interface InstalledPackRecord {
  packId: PackId;
  version: string;
  status: InstalledPackStatus;
  installedAt?: string;
  updatedAt: string;
  installedShards: string[];
  totalShards: number;
  loadedWords: number;
  totalWords: number;
  errorMessage?: string;
}

export type MnemonicType = 'root' | 'assoc' | 'confusable' | 'custom';

export const MNEMONIC_TYPE_LABELS: Record<MnemonicType, string> = {
  root: '词根拆解',
  assoc: '谐音联想',
  confusable: '形近辨析',
  custom: '我的助记',
};

export interface WordMnemonic {
  type: MnemonicType;
  text: string;
  updatedAt?: string;
}

export interface ArchivedWordProgress {
  id: string;
  packId: PackId;
  chapter?: number;
  orderInChapter?: number;
  learnedInChapter: boolean;
  inWordbook: boolean;
  bookStatus: BookStatus;
  srs: SrsState;
  notes?: string;
  mnemonic?: WordMnemonic;
  chopped?: boolean;
  updatedAt: string;
}

export const BUILTIN_CHAPTER_EXAM_META: Record<
  number,
  { examBoard: string; examSkills: ExamSkill[]; examSceneTag: string }
> = {
  1: {
    examBoard: '生物生态与环境能源',
    examSkills: ['reading', 'listening', 'writing'],
    examSceneTag: '读 高频 35–40%',
  },
  2: {
    examBoard: '科技发明、媒体与工程',
    examSkills: ['reading', 'writing'],
    examSceneTag: '读 高频 25%',
  },
  3: {
    examBoard: '教育成长与心理认知',
    examSkills: ['writing', 'reading', 'speaking'],
    examSceneTag: '写 Task2 第一母题',
  },
  4: {
    examBoard: '政府治理、法律犯罪与公共社会',
    examSkills: ['writing', 'reading'],
    examSceneTag: '写 Task2 母题',
  },
  5: {
    examBoard: '听力 Part 1–2 高频生活生存场景',
    examSkills: ['listening', 'speaking'],
    examSceneTag: '听 P1–2 拼写',
  },
};

export interface PosMeaning {
  pos: PosTag;
  meaning: string;
  englishDef?: string;
  pattern?: string;
  collocations?: string[];
  example?: string;
}

export interface WordCollocationItem {
  phrase: string;
  meaning: string;
  example?: string;
}

export interface WordExampleItem {
  sentence: string;
  translation: string;
  note?: string;
}

export interface WordDerivative {
  word: string;
  pos: PosTag | string;
  meaning: string;
}

export type VerificationSourceName = 'free_dictionary' | 'wiktionary' | 'datamuse';
export type VerificationConsensus = 'verified' | 'partial' | 'unverified';

export interface VerificationSourceResult {
  source: VerificationSourceName;
  ok: boolean;
  wordFound: boolean;
  ukPhonetic?: string;
  usPhonetic?: string;
  pos?: PosTag[];
  definitions?: string[];
  examples?: string[];
  frequencyScore?: number;
  error?: string;
}

export interface WordVerificationSummary {
  verifiedAt: string;
  consensus: VerificationConsensus;
  sources: VerificationSourceResult[];
}

export type WordPublishedBy = 'builtin' | 'admin_pipeline' | 'admin_manual' | 'import';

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
  packId?: PackId | 'custom';
  sourcePackIds?: string[];
  examSkills?: ExamSkill[];
  examSceneTag?: string;
  examBoard?: string;
  /** 单词字母组成 / 音节与构词拆解 */
  letterStructure: string;
  /** 美英音标与发音 */
  phonetics: { uk?: string; us?: string };
  /** 词性标签列表 */
  pos: PosTag[];
  /** 分词性释义与用法结构 */
  posMeanings: PosMeaning[];
  /** 词频等级（低 / 中 / 高） */
  frequency: WordFrequency;
  /** 兼容字段：与 frequency === 'high' 同步 */
  isHighFreq: boolean;
  topics: IeltsTopic[];
  /** 高频词组搭配 */
  collocations: WordCollocationItem[];
  /** 例句用法与中文翻译 */
  examples: WordExampleItem[];
  /** 词性派生词族 */
  derivatives: WordDerivative[];
  /** 后台预置或 AI 生成的精炼 AI 释义 / 记忆要点 */
  aiExplanation?: string;
  /** 结构化助记（词根拆解 / 谐音联想 / 形近辨析 / 我的助记），与 static content 解耦 */
  mnemonic?: WordMnemonic;
  /** 已斩词标记：计入已学并从今日到期队列排除 */
  chopped?: boolean;
  /** 最近一次词内 AI 补全时间 */
  aiEnrichedAt?: string;
  /** 是否已在所属 20 词章节中完成初学 */
  learnedInChapter: boolean;
  /** 是否加入生词本 */
  inWordbook: boolean;
  /** 生词本二次复习标记（forgot / fuzzy / known 严格用于生词本复习阶段） */
  bookStatus: BookStatus;
  srs: SrsState;
  source: 'builtin' | 'import' | 'manual';
  /** Set to true whenever the user manually edits a word's static content (decoupled from learning progress) */
  isUserEdited?: boolean;
  publishedBy?: WordPublishedBy;
  verificationSummary?: WordVerificationSummary;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type StoryMode = 'chapter_story' | 'chapter_news' | 'global_story';

export type AiArtifactType =
  | 'word_analysis'
  | 'word_paraphrase'
  | 'chapter_story'
  | 'chapter_news'
  | 'global_story'
  | 'serial_story';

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

export type CheckQuestionType = 'audio_spelling' | 'en_to_meaning' | 'meaning_to_spelling';

export interface CheckPlanItem {
  id: string;
  wordId: string;
  word: string;
  type: CheckQuestionType;
  reason: string;
  priority: 'high' | 'medium' | 'normal';
  completed?: boolean;
  isCorrect?: boolean;
}

export interface AiCheckPlan {
  id: string;
  title: string;
  summary: string;
  createdAt: string;
  origin: 'ai' | 'local';
  providerLabel?: string;
  items: CheckPlanItem[];
  completedAt?: string;
}

export interface AdminPipelineConfig {
  enabled: boolean;
  githubQuery: string;
  autoEnrichWithAi: boolean;
}

export interface CloudSyncConfig {
  enabled: boolean;
  provider: 'github_gist';
  token: string;
  gistId: string;
  autoSync: boolean;
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface IssuedInviteRecord {
  inviteId: string;
  label: string;
  createdAt: string;
  primaryHost: string;
  primaryModel: string;
  fallbackHost?: string;
  includesCloudSync: boolean;
  status: 'active' | 'revoked';
  revokedAt?: string;
  revocationUrl?: string;
}

export interface ActiveInviteGrant {
  inviteId: string;
  label?: string;
  activatedAt: string;
  revocationUrl?: string;
}

export interface InviteRevocationSettings {
  revocationGistId: string;
  revocationRawUrl: string;
}

export type AdminDraftStatus = 'candidate' | 'verified' | 'ready' | 'published';

export type AdminDraftWordAttributes = Omit<
  WordEntry,
  | 'id'
  | 'chapter'
  | 'orderInChapter'
  | 'bookStatus'
  | 'inWordbook'
  | 'learnedInChapter'
  | 'srs'
  | 'source'
  | 'createdAt'
  | 'updatedAt'
>;

export interface AdminDraftWord {
  id: string;
  word: string;
  status: AdminDraftStatus;
  sourceRepo?: string;
  sourceUrl?: string;
  verificationSources: VerificationSourceResult[];
  consensus: VerificationConsensus;
  attributes: AdminDraftWordAttributes;
  publishedWordId?: string;
  publishedChapter?: number;
  createdAt: string;
  updatedAt: string;
}

export type AiProviderType = 'openai_compatible' | 'gemini' | 'ollama';

export interface AiFallbackConfig {
  enabled: boolean;
  provider: AiProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AiProviderConfig {
  provider: AiProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  label?: string;
  temperature?: number;
  timeoutMs?: number;
  fallback?: AiFallbackConfig;
  /** Per-provider API key vault stored strictly locally in IndexedDB (stripped on backup export). */
  providerKeys?: Record<string, string>;
}

export type AiProviderPresetKey =
  | 'modelscope'
  | 'modelscope_backup'
  | 'qianfan'
  | 'deepseek'
  | 'gemini'
  | 'ollama';

export interface AiProviderPreset {
  label: string;
  provider: AiProviderType;
  baseUrl: string;
  model: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderPresetKey, AiProviderPreset> = {
  modelscope: {
    label: '魔搭 ModelScope（每日免费）',
    provider: 'openai_compatible',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    model: 'Qwen/Qwen3.8-Flash-Next',
  },
  modelscope_backup: {
    label: '魔搭备选（DeepSeek 免费）',
    provider: 'openai_compatible',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash',
  },
  qianfan: {
    label: '百度千帆（ERNIE-5.5-Flash）',
    provider: 'openai_compatible',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    model: 'ernie-5.5-flash-preview',
  },
  deepseek: {
    label: 'DeepSeek',
    provider: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  gemini: {
    label: 'Google Gemini',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  ollama: {
    label: 'Ollama 本地离线',
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
  },
};

/**
 * Resolve a stable storage slot key for per-provider API key memory.
 */
export function resolveProviderKeySlot(provider: AiProviderType, baseUrl: string): string {
  if (provider === 'ollama') return 'ollama';
  if (provider === 'gemini') return 'gemini';
  const normalized = baseUrl.trim().toLowerCase();
  if (normalized.includes('modelscope.cn')) return 'modelscope';
  if (normalized.includes('qianfan.baidubce.com')) return 'qianfan';
  if (normalized.includes('deepseek.com')) return 'deepseek';
  if (normalized.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (normalized.includes('api.openai.com')) return 'openai';
  if (normalized.includes('openrouter.ai')) return 'openrouter';
  try {
    const parsed = new URL(normalized);
    if (parsed.hostname) return parsed.hostname;
  } catch {
    // Fallback to provider type
  }
  return provider;
}

export type AccentType = 'uk' | 'us';
export type ThemeMode = 'system' | 'light' | 'dark';
export type LayoutMode = 'mobile' | 'wide';
export type AppTab = 'today' | 'chapters' | 'wordbook' | 'studio' | 'settings' | 'admin';

export interface AppSettings {
  key: 'app';
  accent: AccentType;
  theme: ThemeMode;
  layoutMode: LayoutMode;
  dailyNewLimit: number;
  autoPlayAudio: boolean;
  showPhonetics: boolean;
  activePackId?: ActivePackScope;
  packBaseUrl?: string;
  ai: AiProviderConfig;
  adminPipeline: AdminPipelineConfig;
  cloudSync: CloudSyncConfig;
  issuedInvites?: IssuedInviteRecord[];
  activeInviteGrant?: ActiveInviteGrant | null;
  inviteRevocation?: InviteRevocationSettings;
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
  draftWords?: AdminDraftWord[];
  checkPlans?: AiCheckPlan[];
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
  draftWords?: AdminDraftWord[];
  checkPlans?: AiCheckPlan[];
  settings: AppSettings;
}

export interface WordProgressSyncItem {
  id: string;
  packId?: PackId | 'custom';
  learnedInChapter: boolean;
  inWordbook: boolean;
  bookStatus: BookStatus;
  srs: SrsState;
  notes?: string;
  mnemonic?: WordMnemonic;
  chopped?: boolean;
  updatedAt: string;
}

export interface GistSyncBackupV3 {
  schemaVersion: 3;
  app: 'OpenDict';
  exportedAt: string;
  includesApiKey: boolean;
  installedPacks: InstalledPackRecord[];
  progressItems: WordProgressSyncItem[];
  customWords: WordEntry[];
  wordbookFallbackWords: WordEntry[];
  aiCache: AiCacheEntry[];
  checkPlans: AiCheckPlan[];
  quizSessions: QuizSessionRecord[];
  draftWords: AdminDraftWord[];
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
  packId?: PackId | 'custom';
  examSkills?: ExamSkill[];
  examSceneTag?: string;
  examBoard?: string;
  total: number;
  learnedCount: number;
  wordbookCount: number;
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
