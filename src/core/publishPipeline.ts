import { OpenDictDB, db, normalizeWordId } from '../db';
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

export const PIPELINE_HEADER_NAME = 'X-OpenDict-Pipeline';
export const PIPELINE_HEADER_VALUE = 'enabled';

const MAX_GITHUB_QUERY_LENGTH = 120;
const VALID_WORD_REGEX = /^[a-zA-Z][a-zA-Z\-' ]{0,48}$/;
const SAFE_REPO_FULL_NAME_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const IPA_SYMBOL_HINT_REGEX = /[ˈˌəɪʊɔɑæɛɜʌɒʃʒθðŋːɹɾʔɫɐɵʉɯɤɞɘɚɝ]/;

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

const WEB_GITHUB_STOPWORDS = new Set([
  'about', 'above', 'actions', 'action', 'added', 'admin', 'advanced', 'after', 'again',
  'against', 'align', 'allow', 'almost', 'already', 'always', 'among', 'android', 'angular',
  'another', 'answer', 'apache', 'around', 'array', 'assets', 'asset', 'async', 'audio',
  'author', 'authors', 'await', 'awesome', 'backend', 'backup', 'badge', 'badges', 'based',
  'basic', 'batch', 'because', 'before', 'being', 'below', 'between', 'bilibili', 'black',
  'blank', 'block', 'boolean', 'bootstrap', 'branch', 'branches', 'browser', 'buffer',
  'build', 'built', 'bundle', 'button', 'cache', 'cancel', 'cards', 'category', 'center',
  'change', 'changed', 'changelog', 'chapter', 'chapters', 'chart', 'check', 'checks',
  'chinese', 'choose', 'chrome', 'chunk', 'class', 'clean', 'clear', 'click', 'client',
  'clone', 'close', 'cloud', 'color', 'command', 'commands', 'commit', 'commits', 'common',
  'community', 'compile', 'complete', 'config', 'configuration', 'console', 'contact',
  'content', 'contents', 'context', 'contribute', 'contribution', 'contributions',
  'contributor', 'contributors', 'cookie', 'copyright', 'could', 'count', 'coverage',
  'create', 'created', 'current', 'custom', 'database', 'debug', 'default', 'definition',
  'definitions', 'delete', 'deploy', 'desktop', 'detail', 'details', 'dialog', 'dictionary',
  'directory', 'disable', 'discord', 'docker', 'document', 'documentation', 'double',
  'download', 'downloads', 'during', 'editor', 'either', 'email', 'empty', 'enable',
  'enabled', 'english', 'entries', 'entry', 'error', 'errors', 'eslint', 'event', 'events',
  'every', 'example', 'examples', 'exams', 'export', 'extension', 'failing', 'false',
  'feature', 'features', 'fetch', 'field', 'fields', 'files', 'filter', 'finish', 'firefox',
  'first', 'fixed', 'flashcard', 'flashcards', 'focus', 'folder', 'forks', 'format',
  'formats', 'found', 'framework', 'front', 'frontend', 'function', 'general', 'getting',
  'github', 'global', 'grade', 'grant', 'graph', 'graphql', 'great', 'green', 'group',
  'groups', 'guest', 'guide', 'guidelines', 'header', 'headers', 'heavy', 'height', 'hello',
  'helper', 'history', 'homepage', 'hover', 'however', 'https', 'human', 'icons', 'ielts',
  'image', 'images', 'import', 'improved', 'index', 'initial', 'input', 'install',
  'installation', 'interface', 'iphone', 'issue', 'issues', 'items', 'javascript', 'label',
  'labels', 'language', 'large', 'latest', 'layout', 'learn', 'learning', 'level',
  'library', 'license', 'licenses', 'light', 'limit', 'links', 'linux', 'listening', 'lists',
  'local', 'login', 'logout', 'macos', 'maintainer', 'maintainers', 'manual', 'markdown',
  'master', 'maybe', 'meaning', 'meanings', 'media', 'member', 'memory', 'merge', 'method',
  'metric', 'micro', 'million', 'mobile', 'modal', 'model', 'models', 'modern', 'module',
  'month', 'multiple', 'music', 'narrow', 'neither', 'never', 'nodejs', 'nodes', 'notes',
  'number', 'oauth', 'object', 'offline', 'offset', 'often', 'online', 'opensource',
  'option', 'options', 'orange', 'order', 'other', 'output', 'overview', 'owner', 'package',
  'pages', 'panel', 'param', 'params', 'parse', 'parser', 'parts', 'passing', 'paste',
  'patch', 'paths', 'people', 'perhaps', 'phone', 'phonetic', 'phonetics', 'photo', 'place',
  'plain', 'platform', 'player', 'please', 'plugin', 'point', 'popup', 'power', 'powered',
  'practice', 'press', 'prettier', 'preview', 'previous', 'print', 'private', 'profile',
  'project', 'projects', 'promise', 'pronunciation', 'props', 'provider', 'proxy', 'public',
  'publish', 'purple', 'python', 'query', 'queue', 'quick', 'quite', 'rather', 'react',
  'reading', 'readme', 'ready', 'really', 'record', 'records', 'register', 'release',
  'releases', 'remove', 'removed', 'render', 'report', 'repos', 'repository', 'repositories',
  'request', 'requests', 'reserved', 'reset', 'responsive', 'restore', 'result', 'results',
  'return', 'review', 'right', 'rights', 'roadmap', 'route', 'router', 'rules', 'safari',
  'sample', 'saved', 'scale', 'schema', 'score', 'screen', 'screenshot', 'screenshots',
  'script', 'scripts', 'scroll', 'search', 'second', 'secret', 'section', 'select',
  'sentence', 'sentences', 'serve', 'server', 'service', 'session', 'settings', 'setup',
  'share', 'sheet', 'shell', 'shields', 'short', 'should', 'shown', 'signin', 'signup',
  'simple', 'since', 'single', 'small', 'smart', 'sometimes', 'sound', 'source', 'space',
  'speak', 'speaking', 'special', 'speech', 'speed', 'spell', 'split', 'sponsor', 'sponsors',
  'stack', 'stage', 'standard', 'stars', 'start', 'started', 'starter', 'state', 'static',
  'stats', 'status', 'still', 'storage', 'store', 'story', 'stream', 'string', 'study',
  'style', 'styles', 'submit', 'super', 'support', 'swipe', 'switch', 'system', 'table',
  'tailwind', 'target', 'tasks', 'telegram', 'template', 'terminal', 'terms', 'testing',
  'tests', 'thank', 'thanks', 'their', 'theme', 'there', 'therefore', 'these', 'thing',
  'think', 'third', 'those', 'though', 'thousand', 'thread', 'three', 'through', 'title',
  'toast', 'today', 'toefl', 'toggle', 'token', 'toolkit', 'tools', 'topic', 'topics',
  'total', 'touch', 'trace', 'track', 'train', 'translate', 'translation', 'translations',
  'trees', 'twitter', 'types', 'typescript', 'ubuntu', 'ultra', 'undefined', 'under',
  'unicode', 'union', 'units', 'unless', 'until', 'update', 'updated', 'upload', 'usage',
  'users', 'using', 'usually', 'utility', 'utils', 'valid', 'validate', 'value', 'values',
  'various', 'verify', 'version', 'versions', 'video', 'views', 'vitest', 'vocab',
  'vocabulary', 'voice', 'warning', 'warnings', 'watch', 'watching', 'water', 'webpack',
  'website', 'wechat', 'welcome', 'where', 'whether', 'which', 'while', 'white', 'whole',
  'whose', 'width', 'windows', 'within', 'without', 'wordbook', 'wordlist', 'words',
  'worker', 'workflow', 'workflows', 'world', 'would', 'write', 'writing', 'wrong', 'years',
  'yellow', 'young', 'youtube', 'zhihu',
]);

/**
 * Strip Markdown/HTML/code/URLs/badges and extract clean English candidate words (5-16 letters).
 */
export function extractCleanCandidatesFromText(text: string, limit = 14): string[] {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/www\.\S+/gi, ' ')
    .replace(
      /\b[a-z0-9_-]+\.(?:png|svg|jpg|jpeg|gif|webp|ico|json|csv|txt|md|yml|yaml|js|ts|tsx|jsx|css|html|xml|sh|py|io|com|org|net|edu|gov)\b/gi,
      ' ',
    )
    .replace(/&[a-z0-9#]+;/gi, ' ');

  const matches = cleaned.match(/\b[a-zA-Z]{5,16}\b/g) ?? [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const lower = raw.toLowerCase();
    if (seen.has(lower) || WEB_GITHUB_STOPWORDS.has(lower)) continue;
    seen.add(lower);
    unique.push(lower);
    if (unique.length >= limit) break;
  }
  return unique;
}

/**
 * Extract UK/US IPA phonetic transcriptions (`/..../` or `[....]`) from Wiktionary HTML/text.
 */
export function extractIpaFromText(text: string): { ukPhonetic?: string; usPhonetic?: string } {
  if (!text) return {};
  let ukPhonetic: string | undefined;
  let usPhonetic: string | undefined;

  const isPlausibleIpa = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (trimmed.length < 3 || trimmed.length > 48) return false;
    const inner = trimmed.slice(1, -1);
    if (!inner || /https?:|www\.|\.com|\/|\\|<|>|=/.test(inner)) return false;
    return IPA_SYMBOL_HINT_REGEX.test(inner);
  };

  const classifyAccent = (rawContext: string): 'uk' | 'us' | null => {
    const tail = rawContext.split(/<\/li>|<br\s*\/?>|\n/i).pop() ?? rawContext;
    const plainCtx = stripHtmlTags(tail).toLowerCase();
    const ukMatches = Array.from(plainCtx.matchAll(/\b(uk|rp|received pronunciation|british)\b/g));
    const usMatches = Array.from(plainCtx.matchAll(/\b(us|ga|general american|american)\b/g));
    const lastUk = ukMatches.length > 0 ? (ukMatches[ukMatches.length - 1].index ?? -1) : -1;
    const lastUs = usMatches.length > 0 ? (usMatches[usMatches.length - 1].index ?? -1) : -1;
    if (lastUk === -1 && lastUs === -1) return null;
    return lastUs > lastUk ? 'us' : 'uk';
  };

  // 1. Prefer structured Wiktionary `<span class="IPA">...</span>` with nearby UK/US labels
  const ipaSpanRegex = /<span[^>]*class="[^"]*\bIPA\b[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  let spanMatch: RegExpExecArray | null;
  while ((spanMatch = ipaSpanRegex.exec(text)) !== null) {
    const candidate = stripHtmlTags(spanMatch[1] ?? '').trim();
    if (!/^[\/\[][^\/\]]+[\/\]]$/.test(candidate) || !isPlausibleIpa(candidate)) {
      continue;
    }
    const accent = classifyAccent(
      text.slice(Math.max(0, spanMatch.index - 120), spanMatch.index),
    );
    if (accent === 'uk') {
      ukPhonetic = ukPhonetic ?? candidate;
    } else if (accent === 'us') {
      usPhonetic = usPhonetic ?? candidate;
    } else if (!ukPhonetic) {
      ukPhonetic = candidate;
    } else if (!usPhonetic) {
      usPhonetic = candidate;
    }
    if (ukPhonetic && usPhonetic) break;
  }

  // 2. Plain text / stripped fallback for `/.../` or `[...]` IPA tokens
  if (!ukPhonetic || !usPhonetic) {
    const plain = stripHtmlTags(text);
    const ipaRegex = /(\/[^/\s<>]{2,44}\/|\[[^\[\]\s<>]{2,44}\])/g;
    let m: RegExpExecArray | null;
    while ((m = ipaRegex.exec(plain)) !== null) {
      const token = m[1];
      if (!isPlausibleIpa(token)) continue;
      const accent = classifyAccent(plain.slice(Math.max(0, m.index - 60), m.index));
      if (accent === 'uk') {
        ukPhonetic = ukPhonetic ?? token;
      } else if (accent === 'us') {
        usPhonetic = usPhonetic ?? token;
      } else if (!ukPhonetic) {
        ukPhonetic = token;
      } else if (!usPhonetic && token !== ukPhonetic) {
        usPhonetic = token;
      }
      if (ukPhonetic && usPhonetic) break;
    }
  }

  return {
    ukPhonetic,
    usPhonetic: usPhonetic ?? ukPhonetic,
  };
}

/**
 * Detect empty or unedited placeholder Chinese meanings (e.g. '待补全中文释义', '待补全').
 */
export function isPlaceholderMeaning(meaning: string): boolean {
  const trimmed = (meaning ?? '').trim();
  if (!trimmed) return true;
  return (
    trimmed.includes('待补全') ||
    /^(todo|tbd|placeholder|暂无释义|待补充)$/i.test(trimmed)
  );
}

export interface ExistingWordConflict {
  exists: boolean;
  existingWord?: WordEntry;
  chapter?: number;
  orderInChapter?: number;
}

/**
 * Check whether a word with the same normalized ID already exists in `db.words`.
 */
export async function checkExistingWordConflict(
  word: string,
  database: OpenDictDB = db,
): Promise<ExistingWordConflict> {
  const wordId = normalizeWordId(word);
  if (!wordId) {
    return { exists: false };
  }
  const existing = await database.words.get(wordId);
  if (!existing) {
    return { exists: false };
  }
  return {
    exists: true,
    existingWord: existing,
    chapter: existing.chapter,
    orderInChapter: existing.orderInChapter,
  };
}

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
  const effectiveQuery = (
    query.trim() ||
    pipelineConfig.githubQuery ||
    'ielts vocabulary json OR csv'
  ).slice(0, MAX_GITHUB_QUERY_LENGTH);

  // 1. Try Vite dev/preview middleware first (avoids browser CORS and enriches repo file / README extraction)
  let middlewareHttpError: Error | null = null;
  try {
    const localRes = await fetchJsonWithTimeout(
      `/api/admin/github-search?q=${encodeURIComponent(effectiveQuery)}`,
      fetchImpl,
      9000,
      {
        Accept: 'application/json',
        [PIPELINE_HEADER_NAME]: PIPELINE_HEADER_VALUE,
      },
    );
    const contentType = localRes.headers?.get?.('content-type') ?? '';
    if (localRes.status !== 404 && contentType.includes('application/json')) {
      const data = (await localRes.json()) as GithubSearchResponse & { error?: string };
      if (!localRes.ok) {
        middlewareHttpError = new Error(data.error ?? `GitHub 检索失败（HTTP ${localRes.status}）`);
      } else {
        return data;
      }
    }
  } catch {
    // Middleware unavailable (pure static / Capacitor / Node unit test) -> fall through to direct GitHub REST API
  }

  if (middlewareHttpError) {
    throw middlewareHttpError;
  }

  // 2. Direct GitHub REST API fallback (pure static / Capacitor builds).
  //    NEVER fabricates hardcoded fake candidates: extracts real words from matched repos or reports honestly.
  const directUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    effectiveQuery,
  )}&sort=stars&order=desc&per_page=8`;
  const res = await fetchJsonWithTimeout(directUrl, fetchImpl, 8000, {
    Accept: 'application/vnd.github+json',
  });

  if (res.status === 403 || res.status === 429) {
    throw new Error('GitHub API 触发速率限制（未认证约 10 次/分钟），请稍后重试');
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

  const items = Array.isArray(payload.items) ? payload.items : [];
  const repos: GithubRepoSummary[] = items.map((item) => ({
    fullName: item.full_name ?? 'unknown/repo',
    description: item.description ?? '暂无仓库简介',
    htmlUrl: item.html_url ?? 'https://github.com',
    stars: item.stargazers_count ?? 0,
    language: item.language ?? undefined,
    updatedAt: item.updated_at,
  }));

  const candidates: GithubCandidateWord[] = [];
  const seenWords = new Set<string>();
  let rateLimitedOnContent = false;

  for (const item of items.slice(0, 2)) {
    const fullName = item.full_name ?? '';
    if (!SAFE_REPO_FULL_NAME_REGEX.test(fullName)) continue;

    try {
      const readmeRes = await fetchJsonWithTimeout(
        `https://api.github.com/repos/${fullName}/readme`,
        fetchImpl,
        4000,
        { Accept: 'application/vnd.github.raw+json' },
      );
      if (readmeRes.status === 403 || readmeRes.status === 429) {
        rateLimitedOnContent = true;
        break;
      }
      if (readmeRes.ok) {
        const rawText = (await readmeRes.text()).slice(0, 18000);
        const extracted = extractCleanCandidatesFromText(rawText, 10);
        for (const w of extracted) {
          if (seenWords.has(w)) continue;
          seenWords.add(w);
          candidates.push({
            word: w,
            sourceRepo: fullName,
            sourceUrl: item.html_url ?? `https://github.com/${fullName}`,
            snippet: item.description ?? undefined,
            extractedFrom: 'readme',
          });
        }
      }
    } catch {
      // Non-fatal per-repo README fetch error
    }
  }

  const warning = rateLimitedOnContent
    ? 'GitHub 内容读取触发匿名速率限制，部分仓库未能解析候选词，可稍后重试或直接手动输入单词核验'
    : candidates.length === 0 && repos.length > 0
      ? '已检索到相关仓库，但未从仓库 README 中提取到干净英文候选词，请调整检索词或手动输入单词核验'
      : undefined;

  return {
    query: effectiveQuery,
    repos,
    candidates,
    fetchedAt: new Date().toISOString(),
    rateLimited: rateLimitedOnContent || undefined,
    warning,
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
    const rawBodyText = await res.text();
    const data = JSON.parse(rawBodyText) as {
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
    const inlineIpa = extractIpaFromText(rawBodyText);
    return {
      source: 'wiktionary',
      ok: true,
      wordFound: true,
      ukPhonetic: inlineIpa.ukPhonetic,
      usPhonetic: inlineIpa.usPhonetic,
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

async function fetchWiktionaryIpaFallback(
  word: string,
  fetchImpl: typeof fetch,
): Promise<{ ukPhonetic?: string; usPhonetic?: string }> {
  try {
    const res = await fetchJsonWithTimeout(
      `https://en.wiktionary.org/api/rest_v1/page/html/${encodeURIComponent(word)}`,
      fetchImpl,
      4000,
      { Accept: 'text/html' },
    );
    if (!res.ok) return {};
    const html = (await res.text()).slice(0, 60000);
    return extractIpaFromText(html);
  } catch {
    return {};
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

  const trimmed = word.trim();
  if (!trimmed || !VALID_WORD_REGEX.test(trimmed)) {
    throw new Error('请输入有效的英文单词后再进行多源验证');
  }
  const normalized = trimmed.toLowerCase();

  const fetchImpl = options.fetchImpl ?? fetch;

  // 1. Try local Vite middleware first
  let middlewareHttpError: Error | null = null;
  try {
    const localRes = await fetchJsonWithTimeout(
      `/api/admin/verify-word?word=${encodeURIComponent(normalized)}`,
      fetchImpl,
      7000,
      {
        Accept: 'application/json',
        [PIPELINE_HEADER_NAME]: PIPELINE_HEADER_VALUE,
      },
    );
    const contentType = localRes.headers?.get?.('content-type') ?? '';
    if (localRes.status !== 404 && contentType.includes('application/json')) {
      const data = (await localRes.json()) as VerifyWordResponse & { error?: string };
      if (!localRes.ok) {
        middlewareHttpError = new Error(data.error ?? `多源验证失败（HTTP ${localRes.status}）`);
      } else {
        return data;
      }
    }
  } catch {
    // Middleware unavailable -> fall back cleanly to direct 3-source verification
  }

  if (middlewareHttpError) {
    throw middlewareHttpError;
  }

  // 2. Direct concurrent 3-source fallback (pure static / Capacitor / unit test environments)
  const sources = await Promise.all([
    directVerifyFreeDictionary(normalized, fetchImpl),
    directVerifyWiktionary(normalized, fetchImpl),
    directVerifyDatamuse(normalized, fetchImpl),
  ]);

  const freeDict = sources[0];
  const wiktionary = sources[1];
  const hasAnyIpa = Boolean(
    freeDict.ukPhonetic || freeDict.usPhonetic || wiktionary.ukPhonetic || wiktionary.usPhonetic,
  );
  if (!hasAnyIpa && wiktionary.ok && wiktionary.wordFound) {
    const fallbackIpa = await fetchWiktionaryIpaFallback(normalized, fetchImpl);
    if (fallbackIpa.ukPhonetic) wiktionary.ukPhonetic = fallbackIpa.ukPhonetic;
    if (fallbackIpa.usPhonetic) wiktionary.usPhonetic = fallbackIpa.usPhonetic;
  }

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
    const usedOrders = new Set(lastChapterWords.map((w) => w.orderInChapter));
    let nextOrder = 1;
    while (nextOrder <= CHAPTER_SIZE && usedOrders.has(nextOrder)) {
      nextOrder += 1;
    }
    return {
      chapter: maxChapter,
      orderInChapter: Math.min(CHAPTER_SIZE, nextOrder),
    };
  }

  return {
    chapter: maxChapter + 1,
    orderInChapter: 1,
  };
}

export interface PublishDraftOptions {
  overwriteExisting?: boolean;
  database?: OpenDictDB;
  publishedBy?: 'admin_pipeline' | 'admin_manual';
  now?: Date;
}

/**
 * Validate and publish an AdminDraftWord into the active 20-word chapter lexicon (`db.words`).
 * Blocks placeholder meanings (e.g. '待补全中文释义') and prevents silent overwrites of
 * existing words unless `{ overwriteExisting: true }` is explicitly provided.
 */
export async function publishDraftToLexicon(
  draftId: string,
  dbOrOptions?: OpenDictDB | PublishDraftOptions,
  legacyOptions: Omit<PublishDraftOptions, 'database'> = {},
): Promise<WordEntry> {
  const isDbInstance = dbOrOptions instanceof OpenDictDB;
  const options: PublishDraftOptions = isDbInstance
    ? legacyOptions
    : ((dbOrOptions as PublishDraftOptions | undefined) ?? {});
  const database: OpenDictDB = isDbInstance ? dbOrOptions : (options.database ?? db);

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

  const rawMeanings = Array.isArray(attrs.posMeanings) ? attrs.posMeanings : [];
  if (rawMeanings.length === 0) {
    throw new Error(`词条 "${cleanWord}" 缺少有效中文释义（posMeanings），请补全后再发布`);
  }

  if (rawMeanings.some((m) => isPlaceholderMeaning(m.meaning))) {
    throw new Error(
      `词条 "${cleanWord}" 包含未补全或占位中文释义（如「待补全中文释义」），请填写准确释义后再发布`,
    );
  }

  const validMeanings = rawMeanings.map((m) => ({
    ...m,
    meaning: m.meaning.trim(),
  }));

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = formatLocalDate(now);

  let publishedEntry!: WordEntry;

  await database.transaction('rw', database.words, database.draftWords, async () => {
    const allWords = await database.words.toArray();
    const existing = allWords.find((w) => w.id === wordId);
    if (existing && options.overwriteExisting !== true) {
      throw new Error(
        `WORD_EXISTS:词条「${existing.word}」已存在于第 ${existing.chapter} 章（第 ${existing.orderInChapter}/20 词），如需覆盖更新其 9 项属性请先明确确认`,
      );
    }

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
