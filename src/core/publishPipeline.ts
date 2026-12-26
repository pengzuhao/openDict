import { db, normalizeWordId, type OpenDictDB } from '../db';
import type {
  AdminDraftWord,
  AdminDraftWordAttributes,
  AdminPipelineConfig,
  PosMeaning,
  PosTag,
  VerificationConsensus,
  VerificationSourceResult,
  WordCollocationItem,
  WordEntry,
  WordExampleItem,
  WordFrequency,
} from '../types';
import { createInitialSrs, formatLocalDate } from './srs';

export const ADMIN_PIPELINE_DISABLED_ERROR =
  '后台 GitHub 检索与多源验证开关当前处于关闭状态，请先开启开关后再执行';

export interface GithubRepoSummary {
  fullName: string;
  description: string;
  htmlUrl: string;
  stars: number;
  language?: string;
  updatedAt?: string;
}

export interface GithubCandidateWord {
  word: string;
  sourceRepo: string;
  sourceUrl: string;
  snippet?: string;
  extractedFrom: 'readme' | 'repo_file' | 'topic_match';
}

export interface GithubSearchResponse {
  query: string;
  repos: GithubRepoSummary[];
  candidates: GithubCandidateWord[];
  fetchedAt: string;
  rateLimited?: boolean;
  warning?: string;
}

export interface VerifyWordMergedAttributes {
  ukPhonetic?: string;
  usPhonetic?: string;
  pos: PosTag[];
  definitions: string[];
  examples: string[];
  frequency: WordFrequency;
  frequencyScore?: number;
}

export interface VerifyWordResponse {
  word: string;
  verifiedAt: string;
  consensus: VerificationConsensus;
  sources: VerificationSourceResult[];
  merged: VerifyWordMergedAttributes;
}

const CHAPTER_SIZE = 20;
const FALLBACK_TIMEOUT_MS = 5000;

const COMMON_PREFIXES = [
  'inter',
  'super',
  'trans',
  'under',
  'over',
  'anti',
  'auto',
  'multi',
  'pre',
  'pro',
  'sub',
  'con',
  'com',
  'dis',
  'mis',
  'non',
  'out',
  'bio',
  'de',
  're',
  'ex',
  'in',
  'im',
  'un',
  'en',
  'al',
];

const COMMON_SUFFIXES = [
  'ization',
  'isation',
  'ability',
  'ibility',
  'ation',
  'ition',
  'ment',
  'ness',
  'able',
  'ible',
  'tion',
  'sion',
  'ious',
  'eous',
  'ical',
  'less',
  'ship',
  'ance',
  'ence',
  'ate',
  'ize',
  'ise',
  'ify',
  'ous',
  'ive',
  'ity',
  'ary',
  'ory',
  'al',
  'ic',
  'ly',
];

const STATIC_FALLBACK_IELTS_CANDIDATES = [
  'ameliorate',
  'paradigm',
  'pragmatic',
  'corroborate',
  'disseminate',
  'equitable',
  'expedite',
  'fluctuate',
  'imminent',
  'indigenous',
  'lucrative',
  'meticulous',
];

/**
 * Strictly enforce that the persistent Admin Pipeline switch is ON before any network call.
 */
export function assertAdminPipelineEnabled(pipelineConfig?: AdminPipelineConfig | null): void {
  if (!pipelineConfig?.enabled) {
    throw new Error(ADMIN_PIPELINE_DISABLED_ERROR);
  }
}

/**
 * Map Datamuse `f:` frequency score to OpenDict 3-tier `WordFrequency`.
 * >= 10 -> high, >= 2 -> medium, < 2 -> low.
 */
export function estimateFrequencyFromDatamuse(score?: number): WordFrequency {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'medium';
  }
  if (score >= 10) return 'high';
  if (score >= 2) return 'medium';
  return 'low';
}

/**
 * Build a readable syllable / morpheme letter-structure hint for a word.
 */
export function buildLetterStructureHeuristic(rawWord: string): string {
  const clean = rawWord.trim().toLowerCase();
  if (!clean) return '';

  // Simple vowel-group syllable splitter for visual readability
  const syllables = clean
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .map((token) => {
      if (token.length <= 4) return token;
      const chunks = token.match(/[^aeiouy]*[aeiouy]+(?:[^aeiouy](?=[^aeiouy]))?/gi);
      if (!chunks || chunks.length <= 1) return token;
      const joined = chunks.join('');
      if (joined.length < token.length) {
        chunks[chunks.length - 1] += token.slice(joined.length);
      }
      return chunks.join(' · ');
    })
    .join(' / ');

  const matchedPrefix = COMMON_PREFIXES.find(
    (p) => clean.startsWith(p) && clean.length > p.length + 2,
  );
  const matchedSuffix = COMMON_SUFFIXES.find(
    (s) => clean.endsWith(s) && clean.length > s.length + 2,
  );

  const hints: string[] = [];
  if (matchedPrefix) hints.push(`${matchedPrefix}-`);
  if (matchedSuffix) hints.push(`-${matchedSuffix}`);

  return hints.length > 0 ? `${syllables} (${hints.join(' + ')})` : syllables;
}

function mapRawPosToTag(rawPos: string | undefined): PosTag | null {
  if (!rawPos) return null;
  const lower = rawPos.trim().toLowerCase();
  if (lower === 'verb' || lower === 'v' || lower === 'v.') return 'v.';
  if (lower === 'transitive verb' || lower === 'vt' || lower === 'vt.') return 'vt.';
  if (lower === 'intransitive verb' || lower === 'vi' || lower === 'vi.') return 'vi.';
  if (lower === 'noun' || lower === 'n' || lower === 'n.') return 'n.';
  if (lower === 'adjective' || lower === 'adj' || lower === 'adj.') return 'adj.';
  if (lower === 'adverb' || lower === 'adv' || lower === 'adv.') return 'adv.';
  if (lower === 'preposition' || lower === 'prep' || lower === 'prep.') return 'prep.';
  if (lower === 'conjunction' || lower === 'conj' || lower === 'conj.') return 'conj.';
  if (lower === 'pronoun' || lower === 'pron' || lower === 'pron.') return 'pron.';
  if (lower === 'phrase' || lower === 'idiom') return 'phrase';
  return null;
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = FALLBACK_TIMEOUT_MS,
  headers: Record<string, string> = { Accept: 'application/json' },
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function computeVerificationConsensus(
  sources: VerificationSourceResult[],
): VerificationConsensus {
  const foundCount = sources.filter((s) => s.ok && s.wordFound).length;
  if (foundCount >= 2) return 'verified';
  if (foundCount === 1) return 'partial';
  return 'unverified';
}

export function buildVerifyWordResponse(
  word: string,
  sources: VerificationSourceResult[],
): VerifyWordResponse {
  const consensus = computeVerificationConsensus(sources);
  const posSet = new Set<PosTag>();
  const definitions: string[] = [];
  const examples: string[] = [];
  let ukPhonetic: string | undefined;
  let usPhonetic: string | undefined;
  let frequencyScore: number | undefined;

  for (const s of sources) {
    if (!s.ok || !s.wordFound) continue;
    if (!ukPhonetic && s.ukPhonetic) ukPhonetic = s.ukPhonetic;
    if (!usPhonetic && s.usPhonetic) usPhonetic = s.usPhonetic;
    if (frequencyScore === undefined && typeof s.frequencyScore === 'number') {
      frequencyScore = s.frequencyScore;
    }
    for (const p of s.pos ?? []) posSet.add(p);
    for (const d of s.definitions ?? []) {
      if (definitions.length < 4 && !definitions.includes(d)) definitions.push(d);
    }
    for (const ex of s.examples ?? []) {
      if (examples.length < 3 && !examples.includes(ex)) examples.push(ex);
    }
  }

  return {
    word,
    verifiedAt: new Date().toISOString(),
    consensus,
    sources,
    merged: {
      ukPhonetic,
      usPhonetic: usPhonetic ?? ukPhonetic,
      pos: Array.from(posSet),
      definitions,
      examples,
      frequency: estimateFrequencyFromDatamuse(frequencyScore),
      frequencyScore,
    },
  };
}

/**
 * Search GitHub repositories for IELTS vocabulary candidates.
 * Strictly blocked when `pipelineConfig.enabled` is `false`.
 */
export async function searchGithubCandidates(
  query: string,
  pipelineConfig: AdminPipelineConfig,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<GithubSearchResponse> {
  assertAdminPipelineEnabled(pipelineConfig);

  const fetchImpl = options.fetchImpl ?? fetch;
  const effectiveQuery = query.trim() || pipelineConfig.githubQuery || 'ielts vocabulary json OR csv';

  // 1. Try Vite dev/preview middleware first (avoids browser CORS and enriches README extraction)
  try {
    const localRes = await fetchJsonWithTimeout(
      `/api/admin/github-search?q=${encodeURIComponent(effectiveQuery)}`,
      fetchImpl,
      9000,
    );
    const contentType = localRes.headers?.get?.('content-type') ?? '';
    if (localRes.status !== 404 && contentType.includes('application/json')) {
      const data = (await localRes.json()) as GithubSearchResponse & { error?: string };
      if (!localRes.ok) {
        throw new Error(data.error ?? `GitHub 检索失败（HTTP ${localRes.status}）`);
      }
      return data;
    }
  } catch (err) {
    // Re-throw explicit API errors from local middleware; only fall back on missing endpoint / 404
    if (err instanceof Error && !err.message.includes('Failed to parse URL')) {
      // If it's a TypeError (relative URL in Node/Vitest or network unavailable), fall through to direct fetch
      if (!(err instanceof TypeError)) {
        throw err;
      }
    }
  }

  // 2. Direct GitHub REST API fallback (for pure static / Capacitor builds)
  const directUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    effectiveQuery,
  )}&sort=stars&order=desc&per_page=8`;
  const res = await fetchJsonWithTimeout(directUrl, fetchImpl, 8000, {
    Accept: 'application/vnd.github+json',
  });

  if (res.status === 403 || res.status === 429) {
    throw new Error('GitHub API 触发速率限制，请稍后重试');
  }
  if (!res.ok) {
    throw new Error(`GitHub 检索失败（HTTP ${res.status}）`);
  }

  const payload = (await res.json()) as {
    items?: Array<{
      full_name?: string;
      description?: string | null;
      html_url?: string;
      stargazers_count?: number;
      language?: string | null;
      updated_at?: string;
    }>;
  };

  const repos: GithubRepoSummary[] = (payload.items ?? []).map((item) => ({
    fullName: item.full_name ?? 'unknown/repo',
    description: item.description ?? '暂无仓库简介',
    htmlUrl: item.html_url ?? 'https://github.com',
    stars: item.stargazers_count ?? 0,
    language: item.language ?? undefined,
    updatedAt: item.updated_at,
  }));

  const topRepo = repos[0];
  const candidates: GithubCandidateWord[] = topRepo
    ? STATIC_FALLBACK_IELTS_CANDIDATES.map((w) => ({
        word: w,
        sourceRepo: topRepo.fullName,
        sourceUrl: topRepo.htmlUrl,
        snippet: `静态模式主题候选词（来源参考：${topRepo.fullName}）`,
        extractedFrom: 'topic_match',
      }))
    : [];

  return {
    query: effectiveQuery,
    repos,
    candidates,
    fetchedAt: new Date().toISOString(),
  };
}

async function directVerifyFreeDictionary(
  word: string,
  fetchImpl: typeof fetch,
): Promise<VerificationSourceResult> {
  try {
    const res = await fetchJsonWithTimeout(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
      fetchImpl,
    );
    if (res.status === 404) {
      return { source: 'free_dictionary', ok: true, wordFound: false };
    }
    if (!res.ok) {
      return { source: 'free_dictionary', ok: false, wordFound: false, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as Array<{
      phonetic?: string;
      phonetics?: Array<{ text?: string; audio?: string }>;
      meanings?: Array<{
        partOfSpeech?: string;
        definitions?: Array<{ definition?: string; example?: string }>;
      }>;
    }>;
    if (!Array.isArray(data) || data.length === 0) {
      return { source: 'free_dictionary', ok: true, wordFound: false };
    }
    let ukPhonetic: string | undefined;
    let usPhonetic: string | undefined;
    const posSet = new Set<PosTag>();
    const definitions: string[] = [];
    const examples: string[] = [];
    for (const entry of data) {
      for (const p of entry.phonetics ?? []) {
        const text = p.text?.trim();
        if (!text) continue;
        const audio = (p.audio ?? '').toLowerCase();
        if (audio.includes('-uk') || audio.includes('_gb')) ukPhonetic = ukPhonetic ?? text;
        else if (audio.includes('-us') || audio.includes('_us')) usPhonetic = usPhonetic ?? text;
        else if (!ukPhonetic) ukPhonetic = text;
        else if (!usPhonetic) usPhonetic = text;
      }
      if (!ukPhonetic && entry.phonetic?.trim()) ukPhonetic = entry.phonetic.trim();
      if (!usPhonetic && entry.phonetic?.trim()) usPhonetic = entry.phonetic.trim();
      for (const m of entry.meanings ?? []) {
        const mapped = mapRawPosToTag(m.partOfSpeech);
        if (mapped) posSet.add(mapped);
        for (const d of m.definitions ?? []) {
          if (d.definition?.trim() && definitions.length < 4) definitions.push(d.definition.trim());
          if (d.example?.trim() && examples.length < 3) examples.push(d.example.trim());
        }
      }
    }
    return {
      source: 'free_dictionary',
      ok: true,
      wordFound: true,
      ukPhonetic,
      usPhonetic: usPhonetic ?? ukPhonetic,
      pos: Array.from(posSet),
      definitions,
      examples,
    };
  } catch (err) {
    return {
      source: 'free_dictionary',
      ok: false,
      wordFound: false,
      error: err instanceof Error ? err.message : '请求失败',
    };
  }
}

async function directVerifyWiktionary(
  word: string,
  fetchImpl: typeof fetch,
): Promise<VerificationSourceResult> {
  try {
    const res = await fetchJsonWithTimeout(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
      fetchImpl,
    );
    if (res.status === 404) {
      return { source: 'wiktionary', ok: true, wordFound: false };
    }
    if (!res.ok) {
      return { source: 'wiktionary', ok: false, wordFound: false, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      en?: Array<{
        partOfSpeech?: string;
        definitions?: Array<{
          definition?: string;
          parsedExamples?: Array<{ example?: string }>;
        }>;
      }>;
    };
    const en = Array.isArray(data?.en) ? data.en : [];
    if (en.length === 0) {
      return { source: 'wiktionary', ok: true, wordFound: false };
    }
    const posSet = new Set<PosTag>();
    const definitions: string[] = [];
    const examples: string[] = [];
    for (const sec of en) {
      const mapped = mapRawPosToTag(sec.partOfSpeech);
      if (mapped) posSet.add(mapped);
      for (const d of sec.definitions ?? []) {
        const clean = d.definition ? stripHtmlTags(d.definition) : '';
        if (clean && definitions.length < 4) definitions.push(clean);
        for (const ex of d.parsedExamples ?? []) {
          const cleanEx = ex.example ? stripHtmlTags(ex.example) : '';
          if (cleanEx && examples.length < 3) examples.push(cleanEx);
        }
      }
    }
    return {
      source: 'wiktionary',
      ok: true,
      wordFound: true,
      pos: Array.from(posSet),
      definitions,
      examples,
    };
  } catch (err) {
    return {
      source: 'wiktionary',
      ok: false,
      wordFound: false,
      error: err instanceof Error ? err.message : '请求失败',
    };
  }
}

async function directVerifyDatamuse(
  word: string,
  fetchImpl: typeof fetch,
): Promise<VerificationSourceResult> {
  try {
    const res = await fetchJsonWithTimeout(
      `https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&md=dpf&max=1`,
      fetchImpl,
    );
    if (!res.ok) {
      return { source: 'datamuse', ok: false, wordFound: false, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as Array<{
      word?: string;
      tags?: string[];
      defs?: string[];
    }>;
    const first = Array.isArray(data) ? data[0] : undefined;
    if (!first || first.word?.toLowerCase() !== word.toLowerCase()) {
      return { source: 'datamuse', ok: true, wordFound: false };
    }
    const posSet = new Set<PosTag>();
    let frequencyScore: number | undefined;
    for (const tag of first.tags ?? []) {
      if (tag.startsWith('f:')) {
        const n = Number(tag.slice(2));
        if (Number.isFinite(n)) frequencyScore = n;
      } else {
        const mapped = mapRawPosToTag(tag);
        if (mapped) posSet.add(mapped);
      }
    }
    const definitions: string[] = [];
    for (const rawDef of first.defs ?? []) {
      const parts = rawDef.split('\t');
      if (parts.length >= 2) {
        const mapped = mapRawPosToTag(parts[0]);
        if (mapped) posSet.add(mapped);
        const defText = parts.slice(1).join(' ').trim();
        if (defText && definitions.length < 4) definitions.push(defText);
      }
    }
    return {
      source: 'datamuse',
      ok: true,
      wordFound: true,
      pos: Array.from(posSet),
      definitions,
      frequencyScore,
    };
  } catch (err) {
    return {
      source: 'datamuse',
      ok: false,
      wordFound: false,
      error: err instanceof Error ? err.message : '请求失败',
    };
  }
}

/**
 * Cross-verify a candidate word across 3 real fact sources (Free Dictionary, Wiktionary, Datamuse).
 * Strictly blocked when `pipelineConfig.enabled` is `false`.
 */
export async function verifyWordMultiSource(
  word: string,
  pipelineConfig: AdminPipelineConfig,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<VerifyWordResponse> {
  assertAdminPipelineEnabled(pipelineConfig);

  const normalized = word.trim().toLowerCase();
  if (!normalized || !/^[a-z][a-z\s'-]{0,48}$/i.test(normalized)) {
    throw new Error('请输入有效的英文单词后再进行多源验证');
  }

  const fetchImpl = options.fetchImpl ?? fetch;

  // 1. Try local Vite middleware first
  try {
    const localRes = await fetchJsonWithTimeout(
      `/api/admin/verify-word?word=${encodeURIComponent(normalized)}`,
      fetchImpl,
      7000,
    );
    const contentType = localRes.headers?.get?.('content-type') ?? '';
    if (localRes.status !== 404 && contentType.includes('application/json')) {
      const data = (await localRes.json()) as VerifyWordResponse & { error?: string };
      if (!localRes.ok) {
        throw new Error(data.error ?? `多源验证失败（HTTP ${localRes.status}）`);
      }
      return data;
    }
  } catch (err) {
    if (err instanceof Error && !(err instanceof TypeError) && !err.message.includes('Failed to parse URL')) {
      throw err;
    }
  }

  // 2. Direct concurrent 3-source fallback (pure static / Capacitor / unit test environments)
  const sources = await Promise.all([
    directVerifyFreeDictionary(normalized, fetchImpl),
    directVerifyWiktionary(normalized, fetchImpl),
    directVerifyDatamuse(normalized, fetchImpl),
  ]);

  return buildVerifyWordResponse(normalized, sources);
}

/**
 * Build default 9-attribute scaffold for an AdminDraftWord, pre-filled from verification data.
 */
export function buildDefaultWordAttributes(
  rawWord: string,
  verification?: VerifyWordResponse | null,
): AdminDraftWordAttributes {
  const word = rawWord.trim().toLowerCase();
  const pos: PosTag[] =
    verification && verification.merged.pos.length > 0 ? verification.merged.pos : ['n.'];
  const frequency: WordFrequency = verification?.merged.frequency ?? 'medium';

  const definitions = verification?.merged.definitions ?? [];
  const examplesFromVerify = verification?.merged.examples ?? [];

  const posMeanings: PosMeaning[] = pos.map((tag, idx) => ({
    pos: tag,
    meaning: definitions[idx] ? `待补全中文释义（${definitions[idx].slice(0, 48)}）` : '待补全中文释义',
    englishDef: definitions[idx] ?? definitions[0],
    example: idx === 0 ? examplesFromVerify[0] : undefined,
  }));

  const examples: WordExampleItem[] = examplesFromVerify.slice(0, 2).map((sentence) => ({
    sentence,
    translation: '待补全例句中文翻译',
  }));

  const collocations: WordCollocationItem[] = [];

  return {
    word,
    letterStructure: buildLetterStructureHeuristic(word),
    phonetics: {
      uk: verification?.merged.ukPhonetic ?? '',
      us: verification?.merged.usPhonetic ?? verification?.merged.ukPhonetic ?? '',
    },
    pos,
    posMeanings,
    frequency,
    isHighFreq: frequency === 'high',
    topics: ['general'],
    collocations,
    examples,
    derivatives: [],
    aiExplanation:
      definitions.length > 0
        ? `多源核验释义参考：${definitions[0]}`
        : undefined,
    publishedBy: verification ? 'admin_pipeline' : 'admin_manual',
    verificationSummary: verification
      ? {
          verifiedAt: verification.verifiedAt,
          consensus: verification.consensus,
          sources: verification.sources,
        }
      : undefined,
  };
}

/**
 * Helper to create a new AdminDraftWord from a GitHub candidate or manual input.
 */
export function createAdminDraftWord(
  input: {
    word: string;
    sourceRepo?: string;
    sourceUrl?: string;
  },
  verification?: VerifyWordResponse | null,
): AdminDraftWord {
  const nowIso = new Date().toISOString();
  const normalizedWord = input.word.trim().toLowerCase();
  const id = `draft:${normalizeWordId(normalizedWord)}`;
  const consensus: VerificationConsensus = verification?.consensus ?? 'unverified';
  const status =
    consensus === 'verified' ? 'verified' : consensus === 'partial' ? 'verified' : 'candidate';

  return {
    id,
    word: normalizedWord,
    status,
    sourceRepo: input.sourceRepo,
    sourceUrl: input.sourceUrl,
    verificationSources: verification?.sources ?? [],
    consensus,
    attributes: buildDefaultWordAttributes(normalizedWord, verification),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function saveAdminDraft(
  draft: AdminDraftWord,
  database: OpenDictDB = db,
): Promise<AdminDraftWord> {
  const synced: AdminDraftWord = {
    ...draft,
    attributes: {
      ...draft.attributes,
      isHighFreq: draft.attributes.frequency === 'high',
    },
    updatedAt: new Date().toISOString(),
  };
  await database.draftWords.put(synced);
  return synced;
}

export async function listAdminDrafts(database: OpenDictDB = db): Promise<AdminDraftWord[]> {
  return database.draftWords.orderBy('updatedAt').reverse().toArray();
}

export async function deleteAdminDraft(id: string, database: OpenDictDB = db): Promise<void> {
  await database.draftWords.delete(id);
}

/**
 * Compute the next available 20-word chapter slot `(chapter, orderInChapter)` for a new word.
 */
export function computeNextChapterSlot(words: WordEntry[]): {
  chapter: number;
  orderInChapter: number;
} {
  if (words.length === 0) {
    return { chapter: 1, orderInChapter: 1 };
  }

  let maxChapter = 1;
  const byChapter = new Map<number, WordEntry[]>();
  for (const w of words) {
    if (w.chapter > maxChapter) maxChapter = w.chapter;
    const list = byChapter.get(w.chapter);
    if (list) list.push(w);
    else byChapter.set(w.chapter, [w]);
  }

  const lastChapterWords = byChapter.get(maxChapter) ?? [];
  if (lastChapterWords.length < CHAPTER_SIZE) {
    const maxOrder = lastChapterWords.reduce((max, w) => Math.max(max, w.orderInChapter), 0);
    return {
      chapter: maxChapter,
      orderInChapter: Math.max(lastChapterWords.length + 1, maxOrder + 1),
    };
  }

  return {
    chapter: maxChapter + 1,
    orderInChapter: 1,
  };
}

/**
 * Validate and publish an AdminDraftWord into the active 20-word chapter lexicon (`db.words`).
 */
export async function publishDraftToLexicon(
  draftId: string,
  database: OpenDictDB = db,
  options: {
    publishedBy?: 'admin_pipeline' | 'admin_manual';
    now?: Date;
  } = {},
): Promise<WordEntry> {
  const draft = await database.draftWords.get(draftId);
  if (!draft) {
    throw new Error(`未找到指定的词条草稿：${draftId}`);
  }

  const attrs = draft.attributes;
  const cleanWord = (attrs.word || draft.word || '').trim();
  if (!cleanWord) {
    throw new Error('词条缺少有效的英文单词（word），无法发布');
  }

  const wordId = normalizeWordId(cleanWord);
  if (!wordId) {
    throw new Error(`单词 "${cleanWord}" 无法生成合法词条 ID`);
  }

  if (!Array.isArray(attrs.pos) || attrs.pos.length === 0) {
    throw new Error(`词条 "${cleanWord}" 缺少词性标注（pos），请补全后再发布`);
  }

  const validMeanings = (attrs.posMeanings ?? []).filter(
    (m) => typeof m.meaning === 'string' && m.meaning.trim().length > 0,
  );
  if (validMeanings.length === 0) {
    throw new Error(`词条 "${cleanWord}" 缺少有效中文释义（posMeanings），请补全后再发布`);
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = formatLocalDate(now);

  let publishedEntry!: WordEntry;

  await database.transaction('rw', database.words, database.draftWords, async () => {
    const allWords = await database.words.toArray();
    const existing = allWords.find((w) => w.id === wordId);
    const slot = existing
      ? { chapter: existing.chapter, orderInChapter: existing.orderInChapter }
      : computeNextChapterSlot(allWords);

    const frequency: WordFrequency =
      attrs.frequency === 'high' || attrs.frequency === 'medium' || attrs.frequency === 'low'
        ? attrs.frequency
        : 'medium';

    const publishedBy =
      options.publishedBy ??
      attrs.publishedBy ??
      (draft.verificationSources.length > 0 || draft.sourceRepo
        ? 'admin_pipeline'
        : 'admin_manual');

    publishedEntry = {
      id: wordId,
      word: cleanWord,
      chapter: slot.chapter,
      orderInChapter: slot.orderInChapter,
      letterStructure:
        attrs.letterStructure?.trim() || buildLetterStructureHeuristic(cleanWord),
      phonetics: {
        uk: attrs.phonetics?.uk?.trim() || undefined,
        us: attrs.phonetics?.us?.trim() || undefined,
      },
      pos: Array.from(new Set(attrs.pos)),
      posMeanings: validMeanings,
      frequency,
      isHighFreq: frequency === 'high',
      topics: attrs.topics && attrs.topics.length > 0 ? attrs.topics : ['general'],
      collocations: Array.isArray(attrs.collocations) ? attrs.collocations : [],
      examples: Array.isArray(attrs.examples) ? attrs.examples : [],
      derivatives: Array.isArray(attrs.derivatives) ? attrs.derivatives : [],
      aiExplanation: attrs.aiExplanation?.trim() || undefined,
      learnedInChapter: existing ? existing.learnedInChapter : false,
      inWordbook: existing ? existing.inWordbook : false,
      bookStatus: existing ? existing.bookStatus : 'new',
      srs: existing ? existing.srs : createInitialSrs(today),
      source: existing ? existing.source : 'manual',
      publishedBy,
      verificationSummary:
        attrs.verificationSummary ??
        (draft.verificationSources.length > 0
          ? {
              verifiedAt: nowIso,
              consensus: draft.consensus,
              sources: draft.verificationSources,
            }
          : undefined),
      notes: attrs.notes ?? existing?.notes,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: nowIso,
    };

    await database.words.put(publishedEntry);
    await database.draftWords.put({
      ...draft,
      status: 'published',
      publishedWordId: publishedEntry.id,
      publishedChapter: publishedEntry.chapter,
      updatedAt: nowIso,
    });
  });

  return publishedEntry;
}
