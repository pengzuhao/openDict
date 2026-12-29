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

export const ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR =
  '当前处于静态托管或未启动本地词库中间件，在线检索与三源核验暂不可用；你仍可手动建词编辑，或本地运行 pnpm dev 使用完整发布台。';

export class AdminMiddlewareUnavailableError extends Error {
  readonly code = 'MIDDLEWARE_UNAVAILABLE' as const;
  readonly status?: number;

  constructor(message = ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR, status?: number) {
    super(message);
    this.name = 'AdminMiddlewareUnavailableError';
    this.status = status;
  }
}

export const PIPELINE_HEADER_NAME = 'X-OpenDict-Pipeline';
export const PIPELINE_HEADER_VALUE = 'enabled';

const MAX_GITHUB_QUERY_LENGTH = 120;
const VALID_WORD_REGEX = /^[a-zA-Z][a-zA-Z\-' ]{0,48}$/;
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
  // Common English function/prose words
  'about', 'above', 'added', 'after', 'again', 'against', 'almost', 'already', 'always',
  'among', 'another', 'answer', 'around', 'because', 'before', 'being', 'below', 'between',
  'black', 'could', 'during', 'either', 'empty', 'every', 'first', 'found', 'general',
  'great', 'green', 'heavy', 'hello', 'however', 'human', 'large', 'latest', 'light',
  'maybe', 'million', 'month', 'narrow', 'neither', 'never', 'often', 'orange', 'other',
  'others', 'people', 'perhaps', 'place', 'plain', 'please', 'point', 'purple', 'quick',
  'quite', 'rather', 'ready', 'really', 'right', 'second', 'should', 'shown', 'simple',
  'since', 'single', 'small', 'smart', 'sometimes', 'sound', 'space', 'special', 'stage',
  'start', 'started', 'still', 'story', 'super', 'thank', 'thanks', 'their', 'there',
  'therefore', 'these', 'thing', 'think', 'third', 'those', 'though', 'thousand', 'three',
  'through', 'today', 'total', 'under', 'unless', 'until', 'using', 'usually', 'various',
  'water', 'welcome', 'where', 'whether', 'which', 'while', 'white', 'whole', 'whose',
  'within', 'without', 'world', 'would', 'wrong', 'years', 'yellow', 'young',
  // Countries, regions, nationalities, languages, cities
  'america', 'american', 'australia', 'australian', 'britain', 'british', 'canada',
  'canadian', 'china', 'chinese', 'england', 'europe', 'european', 'france', 'french',
  'german', 'germany', 'india', 'indian', 'italy', 'italian', 'japan', 'japanese',
  'korea', 'korean', 'london', 'mexico', 'mexican', 'russia', 'russian', 'spain',
  'spanish', 'sweden', 'swedish', 'taiwan', 'tokyo', 'toronto', 'united', 'states',
  'kingdom', 'vancouver', 'beijing', 'shanghai',
  // Common proper names showing up in README credits/examples
  'russell', 'david', 'michael', 'james', 'robert', 'william', 'peter', 'chris', 'sarah',
  'emily', 'alice', 'daniel', 'kevin', 'brian', 'steve', 'frank', 'george', 'henry',
  'thomas', 'richard', 'charles', 'andrew', 'joseph',
  // Brands, platforms, AI/voice/podcast/social sites, tech stack
  'android', 'angular', 'anthropic', 'apache', 'apple', 'baicizhan', 'bilibili', 'bootstrap',
  'cambridge', 'chatgpt', 'chrome', 'claude', 'cloudflare', 'collins', 'copilot', 'cursor',
  'deepseek', 'discord', 'docker', 'douban', 'duolingo', 'elevenlabs', 'eslint', 'eudic',
  'facebook', 'figma', 'firefox', 'gemini', 'github', 'gitlab', 'google', 'graphql',
  'instagram', 'iphone', 'javascript', 'kubernetes', 'linkedin', 'linux', 'longman',
  'macos', 'medium', 'memrise', 'merriam', 'microsoft', 'mojidict', 'netflix', 'netlify',
  'nodejs', 'notion', 'obsidian', 'openai', 'patreon', 'podcast', 'podcasts', 'postman',
  'prettier', 'python', 'quizlet', 'react', 'reddit', 'safari', 'shanbay', 'shields',
  'slack', 'spotify', 'substack', 'tailwind', 'telegram', 'tiktok', 'twitter', 'typescript',
  'ubuntu', 'vercel', 'vitest', 'vscode', 'webpack', 'webster', 'wechat', 'weibo',
  'whisper', 'wikipedia', 'wiktionary', 'windows', 'ximalaya', 'youdao', 'youtube', 'zhihu',
  // GitHub, README, docs, repo meta, site/channel navigation tokens
  'access', 'account', 'acknowledgements', 'acknowledgments', 'action', 'actions', 'admin',
  'advanced', 'align', 'allow', 'alpha', 'archive', 'archives', 'array', 'article',
  'articles', 'asset', 'assets', 'async', 'audio', 'author', 'authors', 'await', 'awesome',
  'backend', 'backup', 'backups', 'badge', 'badges', 'based', 'basic', 'batch', 'beginner',
  'blog', 'blogs', 'boolean', 'branch', 'branches', 'browser', 'buffer', 'build', 'built',
  'bundle', 'button', 'cache', 'cancel', 'cards', 'category', 'center', 'change', 'changed',
  'changelog', 'channel', 'channels', 'chapter', 'chapters', 'chart', 'check', 'checks',
  'choose', 'chunk', 'class', 'clean', 'clear', 'click', 'client', 'clone', 'close',
  'cloud', 'collection', 'collections', 'color', 'command', 'commands', 'commit', 'commits',
  'common', 'community', 'compile', 'complete', 'config', 'configuration', 'console',
  'contact', 'content', 'contents', 'context', 'contribute', 'contributing', 'contribution',
  'contributions', 'contributor', 'contributors', 'cookie', 'copyright', 'count', 'course',
  'courses', 'coverage', 'create', 'created', 'credits', 'curated', 'current', 'custom',
  'daily', 'database', 'debug', 'default', 'delete', 'demos', 'deploy', 'desktop', 'detail',
  'details', 'dialog', 'directory', 'disable', 'discussion', 'discussions', 'document',
  'documentation', 'donate', 'donation', 'double', 'download', 'downloads', 'draft', 'editor',
  'email', 'emails', 'enable', 'enabled', 'entries', 'entry', 'episode', 'episodes', 'error',
  'errors', 'event', 'events', 'export', 'extension', 'extensions', 'failing', 'false',
  'feature', 'features', 'featured', 'feedback', 'fetch', 'field', 'fields', 'files',
  'filter', 'finish', 'fixed', 'folder', 'folders', 'follow', 'forks', 'format', 'formats',
  'forum', 'forums', 'framework', 'front', 'frontend', 'function', 'getting', 'global',
  'grant', 'graph', 'group', 'groups', 'guest', 'guide', 'guidelines', 'guides', 'header',
  'headers', 'height', 'helper', 'history', 'homepage', 'hover', 'https', 'icons', 'image',
  'images', 'import', 'important', 'improved', 'index', 'initial', 'input', 'install',
  'installation', 'interface', 'intro', 'introduction', 'issue', 'issues', 'items', 'label',
  'labels', 'layout', 'lesson', 'lessons', 'level', 'library', 'license', 'licenses',
  'limit', 'links', 'lists', 'local', 'login', 'logout', 'maintainer', 'maintainers',
  'manual', 'markdown', 'master', 'media', 'member', 'memory', 'merge', 'method', 'metric',
  'micro', 'mirror', 'mirrors', 'mobile', 'modal', 'model', 'models', 'modern', 'module',
  'monthly', 'multiple', 'music', 'newsletter', 'nodes', 'notes', 'number', 'oauth',
  'object', 'official', 'offline', 'offset', 'online', 'opensource', 'option', 'options',
  'order', 'output', 'overview', 'owner', 'package', 'pages', 'panel', 'param', 'params',
  'parse', 'parser', 'parts', 'passing', 'paste', 'patch', 'paths', 'phone', 'photo',
  'platform', 'player', 'playlist', 'playlists', 'plugin', 'plugins', 'policy', 'popular',
  'popup', 'power', 'powered', 'press', 'preview', 'previous', 'print', 'privacy', 'private',
  'profile', 'project', 'projects', 'promise', 'props', 'provider', 'proxy', 'public',
  'publish', 'pulls', 'query', 'queue', 'recommended', 'record', 'records', 'reference',
  'references', 'register', 'release', 'releases', 'remove', 'removed', 'render', 'report',
  'repos', 'repository', 'repositories', 'request', 'requests', 'reserved', 'reset',
  'resource', 'resources', 'responsive', 'restore', 'result', 'results', 'return', 'review',
  'rights', 'roadmap', 'route', 'router', 'rules', 'sample', 'saved', 'scale', 'schema',
  'screen', 'screenshot', 'screenshots', 'script', 'scripts', 'scroll', 'search', 'secret',
  'section', 'sections', 'select', 'series', 'serve', 'server', 'service', 'session',
  'settings', 'setup', 'share', 'sheet', 'sheets', 'shell', 'signin', 'signup', 'sites',
  'source', 'speed', 'spell', 'split', 'sponsor', 'sponsors', 'stack', 'standard', 'stars',
  'starter', 'state', 'static', 'stats', 'status', 'storage', 'store', 'stream', 'string',
  'style', 'styles', 'submit', 'subtitle', 'subtitles', 'summary', 'support', 'survey',
  'swipe', 'switch', 'system', 'table', 'target', 'tasks', 'template', 'templates',
  'terminal', 'terms', 'testing', 'tests', 'theme', 'themes', 'thread', 'title', 'toast',
  'toggle', 'token', 'toolkit', 'tools', 'topic', 'topics', 'touch', 'trace', 'track',
  'train', 'transcript', 'transcripts', 'trees', 'trending', 'tutorial', 'tutorials',
  'types', 'ultra', 'undefined', 'unicode', 'union', 'units', 'unofficial', 'update',
  'updated', 'updates', 'upload', 'usage', 'users', 'utility', 'utils', 'valid', 'validate',
  'value', 'values', 'verify', 'version', 'versions', 'video', 'videos', 'views', 'voice',
  'warning', 'warnings', 'watch', 'watching', 'website', 'websites', 'weekly', 'width',
  'worker', 'workflow', 'workflows',
  // Vocabulary / exam / dictionary meta tokens
  'accent', 'accents', 'academic', 'antonyms', 'collocation', 'collocations', 'definition', 'definitions',
  'dictionaries', 'dictionary', 'english', 'example', 'examples', 'exams', 'exercise',
  'exercises', 'flashcard', 'flashcards', 'fluency', 'glossary', 'grade', 'grammar',
  'headword', 'ielts', 'intermediate', 'kaoyan', 'language', 'learn', 'learning',
  'listening', 'meaning', 'meanings', 'native', 'oxford', 'phonetic', 'phonetics',
  'practice', 'pronunciation', 'quizzes', 'reading', 'repetition', 'score', 'scores',
  'sentence', 'sentences', 'spaced', 'speak', 'speaker', 'speakers', 'speaking', 'study',
  'synonyms', 'thesaurus', 'toefl', 'translate', 'translation', 'translations', 'vocab',
  'vocabulary', 'wordbook', 'wordlist', 'words', 'write', 'writing',
]);

function isCleanCandidateWord(raw: string): boolean {
  if (!/^[a-zA-Z]{5,16}$/.test(raw)) return false;
  if (/[a-z][A-Z]/.test(raw)) return false;
  if (raw === raw.toUpperCase()) return false;
  return !WEB_GITHUB_STOPWORDS.has(raw.toLowerCase());
}

/**
 * Strip Markdown/HTML/code/URLs/badges and prefer extracting clean English candidate words
 * from structured word-list/gloss lines (CSV/TSV/bulleted gloss/table rows) before denoised prose.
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
    .replace(/\b[\w.-]+@[\w.-]+\.\w+\b/g, ' ')
    .replace(
      /\b[a-z0-9_-]+\.(?:png|svg|jpg|jpeg|gif|webp|ico|json|csv|tsv|txt|md|yml|yaml|js|ts|tsx|jsx|css|html|xml|sh|py|io|com|org|net|edu|gov)\b/gi,
      ' ',
    )
    .replace(/&[a-z0-9#]+;/gi, ' ');

  const unique: string[] = [];
  const seen = new Set<string>();
  const addWord = (raw: string): boolean => {
    if (!isCleanCandidateWord(raw)) return false;
    const lower = raw.toLowerCase();
    if (seen.has(lower)) return false;
    seen.add(lower);
    unique.push(lower);
    return true;
  };

  const lines = cleaned.split(/\r?\n/);
  const glossPatterns: RegExp[] = [
    /^\s*(?:[-*+•]|\d+[.)])\s*(?:\*\*)?([a-zA-Z]{5,16})(?:\*\*)?\s*(?:[:\-–—\t|]|\/[^/\n]{1,32}\/|\[[^\]\n]{1,32}\])\s*(.+)$/,
    /^\s*\|\s*(?:\*\*)?([a-zA-Z]{5,16})(?:\*\*)?\s*\|\s*([^|\n]+)\|/,
    /^\s*["']?([a-zA-Z]{5,16})["']?\s*[,\t]\s*(.+)$/,
    /^\s*(?:\*\*)?([a-zA-Z]{5,16})(?:\*\*)?\s+(?:\/[^/\n]{1,32}\/|\[[^\]\n]{1,32}\]|(?:n|v|vt|vi|adj|adv|prep|conj)\.)\s*(.+)$/,
  ];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    for (const pattern of glossPatterns) {
      const m = pattern.exec(trimmed);
      if (!m) continue;
      const headword = m[1];
      const rest = m[2] ?? '';
      if (
        ['word', 'headword', 'term', 'entry', 'vocabulary'].includes(headword.toLowerCase()) ||
        /^[\s\-:|]+$/.test(rest)
      ) {
        break;
      }
      if (
        /^\s*(?:[-*+•]|\d+[.)])/.test(trimmed) &&
        !/[\u4e00-\u9fff]|(?:^|\s)(?:n|v|vt|vi|adj|adv|prep|conj)\.|\/[^/]+\/|\[[^\]]+\]/.test(
          rest,
        )
      ) {
        break;
      }
      addWord(headword);
      break;
    }
    if (unique.length >= limit) return unique;
  }

  if (unique.length >= 3) {
    return unique;
  }

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('|')) continue;
    const tokenRegex = /(^|[:;,.!?\s(\["'])([a-zA-Z]{5,16})\b/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRegex.exec(trimmed)) !== null) {
      const raw = m[2];
      const isCapitalized = raw[0] >= 'A' && raw[0] <= 'Z';
      const prefix = trimmed.slice(Math.max(0, m.index - 2), m.index + (m[1]?.length ?? 0));
      if (isCapitalized && !prefix.includes(':')) continue;
      addWord(raw);
      if (unique.length >= limit) return unique;
    }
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
 * Missing / non-positive scores default to `medium` (unknown-safe) so academic IELTS
 * words like `resilience` or `paradigm` are not misclassified as low frequency.
 * >= 10 -> high, >= 0.5 -> medium, 0 < score < 0.5 -> low.
 */
export function estimateFrequencyFromDatamuse(score?: number): WordFrequency {
  if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0) {
    return 'medium';
  }
  if (score >= 10) return 'high';
  if (score >= 0.5) return 'medium';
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

async function fetchAdminMiddlewareJson<T>(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  fallbackErrorPrefix: string,
): Promise<T> {
  let localRes: Response;
  try {
    localRes = await fetchJsonWithTimeout(url, fetchImpl, timeoutMs, {
      Accept: 'application/json',
      [PIPELINE_HEADER_NAME]: PIPELINE_HEADER_VALUE,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`${fallbackErrorPrefix}请求超时，请检查本地 pnpm dev 服务与网络连接后重试。`);
    }
    throw new AdminMiddlewareUnavailableError(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR);
  }

  const contentType = (localRes.headers?.get?.('content-type') ?? '').toLowerCase();
  const isJson = contentType.includes('application/json');

  // Strict check: 404 or any non-JSON response (e.g. SPA HTML fallback) means middleware is unavailable.
  if (localRes.status === 404 || !isJson) {
    throw new AdminMiddlewareUnavailableError(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR, localRes.status);
  }

  let data: (T & { error?: string }) | null = null;
  try {
    data = (await localRes.json()) as T & { error?: string };
  } catch {
    throw new AdminMiddlewareUnavailableError(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR, localRes.status);
  }

  if (!localRes.ok) {
    throw new Error(data?.error ?? `${fallbackErrorPrefix}（HTTP ${localRes.status}）`);
  }

  return data;
}

/**
 * Search GitHub repositories for IELTS vocabulary candidates via local Vite middleware.
 * Strictly blocked when `pipelineConfig.enabled` is `false`.
 * Throws `AdminMiddlewareUnavailableError` on 404 / non-JSON HTML / unreachable middleware.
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

  return fetchAdminMiddlewareJson<GithubSearchResponse>(
    `/api/admin/github-search?q=${encodeURIComponent(effectiveQuery)}`,
    fetchImpl,
    9000,
    'GitHub 检索失败',
  );
}

/**
 * Cross-verify a candidate word across 3 real fact sources (Free Dictionary, Wiktionary, Datamuse)
 * via local Vite middleware.
 * Strictly blocked when `pipelineConfig.enabled` is `false`.
 * Throws `AdminMiddlewareUnavailableError` on 404 / non-JSON HTML / unreachable middleware.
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

  return fetchAdminMiddlewareJson<VerifyWordResponse>(
    `/api/admin/verify-word?word=${encodeURIComponent(normalized)}`,
    fetchImpl,
    7000,
    '多源验证失败',
  );
}

/**
 * Build default 9-attribute scaffold for an AdminDraftWord, pre-filled from verification data.
 * Strictly separates CN meaning and EN definition fields (never stuffs English text into Chinese fields).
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
    // Leave Chinese meaning strictly empty when no reliable Chinese source is available
    // so truncated English definitions never contaminate the Chinese field.
    meaning: '',
    englishDef: definitions[idx] ?? definitions[0],
    example: idx === 0 ? examplesFromVerify[0] : undefined,
  }));

  const examples: WordExampleItem[] = examplesFromVerify.slice(0, 2).map((sentence) => ({
    sentence,
    translation: '',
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
    aiExplanation: undefined,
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

    const targetPackId = existing ? (existing.packId ?? 'ielts-core') : 'custom';
    const slot = existing
      ? { chapter: existing.chapter, orderInChapter: existing.orderInChapter }
      : computeNextChapterSlot(allWords.filter((w) => (w.packId ?? 'ielts-core') === 'custom'));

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
      packId: targetPackId,
      sourcePackIds:
        existing?.sourcePackIds && existing.sourcePackIds.length > 0
          ? [...existing.sourcePackIds]
          : [targetPackId],
      ...(existing?.examSkills && existing.examSkills.length > 0
        ? { examSkills: [...existing.examSkills] }
        : {}),
      ...(existing?.examSceneTag ? { examSceneTag: existing.examSceneTag } : {}),
      ...(existing?.examBoard ? { examBoard: existing.examBoard } : {}),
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
      isUserEdited: true,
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
