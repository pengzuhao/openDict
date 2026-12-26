import type { Plugin } from 'vite';
import type {
  PosTag,
  VerificationConsensus,
  VerificationSourceResult,
  WordFrequency,
} from '../src/types';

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

export const PIPELINE_HEADER_NAME = 'x-opendict-pipeline';
export const PIPELINE_HEADER_VALUE = 'enabled';

const REQUEST_TIMEOUT_MS = 5000;
const GITHUB_TIMEOUT_MS = 8000;
const MAX_GITHUB_QUERY_LENGTH = 120;
const VALID_WORD_REGEX = /^[a-zA-Z][a-zA-Z\-' ]{0,48}$/;
const SAFE_REPO_FULL_NAME_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const IPA_SYMBOL_HINT_REGEX = /[ˈˌəɪʊɔɑæɛɜʌɒʃʒθðŋːɹɾʔɫɐɵʉɯɤɞɘɚɝ]/;
const USER_AGENT = 'OpenDict-Admin-Pipeline/1.0 (+https://github.com/opendict)';

const STOPWORDS = new Set([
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

const IGNORED_REPO_DATA_FILES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'composer.json',
  'manifest.json',
  'license.txt',
  'requirements.txt',
  'robots.txt',
  'humans.txt',
  'cname.txt',
]);

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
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

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extract UK/US IPA phonetic strings (`/..../` or `[....]`) from Wiktionary REST HTML or text.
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
    // Only look at the segment after the last list-item/line break so previous IPA labels never bleed in
    const tail = rawContext.split(/<\/li>|<br\s*\/?>|\n/i).pop() ?? rawContext;
    const plainCtx = stripHtml(tail).toLowerCase();
    const ukMatches = Array.from(plainCtx.matchAll(/\b(uk|rp|received pronunciation|british)\b/g));
    const usMatches = Array.from(plainCtx.matchAll(/\b(us|ga|general american|american)\b/g));
    const lastUk = ukMatches.length > 0 ? (ukMatches[ukMatches.length - 1].index ?? -1) : -1;
    const lastUs = usMatches.length > 0 ? (usMatches[usMatches.length - 1].index ?? -1) : -1;
    if (lastUk === -1 && lastUs === -1) return null;
    return lastUs > lastUk ? 'us' : 'uk';
  };

  // 1. Prefer structured `<span class="IPA">...</span>` with nearby UK/US accent hints
  const ipaSpanRegex = /<span[^>]*class="[^"]*\bIPA\b[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  let spanMatch: RegExpExecArray | null;
  while ((spanMatch = ipaSpanRegex.exec(text)) !== null) {
    const candidate = stripHtml(spanMatch[1] ?? '').trim();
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

  // 2. Fallback scan over plain text for `/.../` or `[...]` IPA tokens
  if (!ukPhonetic || !usPhonetic) {
    const plain = stripHtml(text);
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

async function queryFreeDictionary(
  word: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VerificationSourceResult> {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } },
      REQUEST_TIMEOUT_MS,
      fetchImpl,
    );
    if (res.status === 404) {
      return { source: 'free_dictionary', ok: true, wordFound: false };
    }
    if (!res.ok) {
      return {
        source: 'free_dictionary',
        ok: false,
        wordFound: false,
        error: `HTTP ${res.status}`,
      };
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
        if (audio.includes('-uk') || audio.includes('_gb')) {
          ukPhonetic = ukPhonetic ?? text;
        } else if (audio.includes('-us') || audio.includes('_us')) {
          usPhonetic = usPhonetic ?? text;
        } else if (!ukPhonetic) {
          ukPhonetic = text;
        } else if (!usPhonetic) {
          usPhonetic = text;
        }
      }
      if (!ukPhonetic && entry.phonetic?.trim()) {
        ukPhonetic = entry.phonetic.trim();
      }
      if (!usPhonetic && entry.phonetic?.trim()) {
        usPhonetic = entry.phonetic.trim();
      }

      for (const meaning of entry.meanings ?? []) {
        const mapped = mapRawPosToTag(meaning.partOfSpeech);
        if (mapped) posSet.add(mapped);
        for (const def of meaning.definitions ?? []) {
          if (def.definition?.trim() && definitions.length < 4) {
            definitions.push(def.definition.trim());
          }
          if (def.example?.trim() && examples.length < 3) {
            examples.push(def.example.trim());
          }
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

async function queryWiktionary(
  word: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VerificationSourceResult> {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } },
      REQUEST_TIMEOUT_MS,
      fetchImpl,
    );
    if (res.status === 404) {
      return { source: 'wiktionary', ok: true, wordFound: false };
    }
    if (!res.ok) {
      return {
        source: 'wiktionary',
        ok: false,
        wordFound: false,
        error: `HTTP ${res.status}`,
      };
    }

    const rawBody = await res.text();
    const data = JSON.parse(rawBody) as {
      en?: Array<{
        partOfSpeech?: string;
        definitions?: Array<{
          definition?: string;
          parsedExamples?: Array<{ example?: string }>;
        }>;
      }>;
    };

    const enSections = Array.isArray(data?.en) ? data.en : [];
    if (enSections.length === 0) {
      return { source: 'wiktionary', ok: true, wordFound: false };
    }

    const posSet = new Set<PosTag>();
    const definitions: string[] = [];
    const examples: string[] = [];

    for (const sec of enSections) {
      const mapped = mapRawPosToTag(sec.partOfSpeech);
      if (mapped) posSet.add(mapped);
      for (const def of sec.definitions ?? []) {
        const cleanDef = def.definition ? stripHtml(def.definition) : '';
        if (cleanDef && definitions.length < 4) {
          definitions.push(cleanDef);
        }
        for (const ex of def.parsedExamples ?? []) {
          const cleanEx = ex.example ? stripHtml(ex.example) : '';
          if (cleanEx && examples.length < 3) {
            examples.push(cleanEx);
          }
        }
      }
    }

    const inlineIpa = extractIpaFromText(rawBody);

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

async function queryWiktionaryHtmlIpaFallback(
  word: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ukPhonetic?: string; usPhonetic?: string }> {
  try {
    const res = await fetchWithTimeout(
      `https://en.wiktionary.org/api/rest_v1/page/html/${encodeURIComponent(word)}`,
      { headers: { Accept: 'text/html', 'User-Agent': USER_AGENT } },
      4000,
      fetchImpl,
    );
    if (!res.ok) return {};
    const html = (await res.text()).slice(0, 60000);
    return extractIpaFromText(html);
  } catch {
    return {};
  }
}

async function queryDatamuse(
  word: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VerificationSourceResult> {
  const url = `https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&md=dpf&max=1`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } },
      REQUEST_TIMEOUT_MS,
      fetchImpl,
    );
    if (!res.ok) {
      return {
        source: 'datamuse',
        ok: false,
        wordFound: false,
        error: `HTTP ${res.status}`,
      };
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
        const parsed = Number(tag.slice(2));
        if (Number.isFinite(parsed)) {
          frequencyScore = parsed;
        }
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
        if (defText && definitions.length < 4) {
          definitions.push(defText);
        }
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

function estimateFrequency(score?: number): WordFrequency {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'medium';
  }
  if (score >= 10) return 'high';
  if (score >= 2) return 'medium';
  return 'low';
}

function mergeVerificationResults(
  word: string,
  sources: VerificationSourceResult[],
): VerifyWordResponse {
  const verifiedCount = sources.filter((s) => s.ok && s.wordFound).length;
  const consensus: VerificationConsensus =
    verifiedCount >= 2 ? 'verified' : verifiedCount === 1 ? 'partial' : 'unverified';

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
      if (definitions.length < 4 && !definitions.includes(d)) {
        definitions.push(d);
      }
    }
    for (const ex of s.examples ?? []) {
      if (examples.length < 3 && !examples.includes(ex)) {
        examples.push(ex);
      }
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
      frequency: estimateFrequency(frequencyScore),
      frequencyScore,
    },
  };
}

/**
 * Strip fenced code blocks, inline code, HTML tags, Markdown image/link URLs, shields/badges,
 * and filter out comprehensive web/GitHub stopwords to return clean lowercase English words (5-16 chars).
 */
export function extractCandidateWordsFromText(text: string, limit = 14): string[] {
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
    if (seen.has(lower) || STOPWORDS.has(lower)) continue;
    seen.add(lower);
    unique.push(lower);
    if (unique.length >= limit) break;
  }
  return unique;
}

/**
 * Extract clean vocabulary headwords from a structured `.json`, `.csv`, or `.txt` lexicon file.
 */
export function extractWordsFromLexiconFile(
  content: string,
  filename: string,
  limit = 14,
): string[] {
  const lowerName = filename.toLowerCase();
  const unique: string[] = [];
  const seen = new Set<string>();
  const pushIfClean = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const w = raw.trim().toLowerCase();
    if (!/^[a-z]{5,16}$/.test(w) || STOPWORDS.has(w) || seen.has(w)) return;
    seen.add(w);
    unique.push(w);
  };

  if (lowerName.endsWith('.json')) {
    try {
      const parsed = JSON.parse(content) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { words?: unknown }).words)
          ? ((parsed as { words: unknown[] }).words)
          : [];
      for (const item of arr) {
        if (typeof item === 'string') {
          pushIfClean(item);
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          pushIfClean(obj.word ?? obj.headWord ?? obj.term ?? obj.name);
        }
        if (unique.length >= limit) return unique;
      }
    } catch {
      // Fall back to line-based extraction for JSONL or truncated JSON
      const wordFieldRegex = /"(?:word|headWord|term)"\s*:\s*"([a-zA-Z]{5,16})"/g;
      let m: RegExpExecArray | null;
      while ((m = wordFieldRegex.exec(content)) !== null) {
        pushIfClean(m[1]);
        if (unique.length >= limit) return unique;
      }
    }
  } else {
    const lines = content.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
      const firstCell = trimmed.split(/[,\t|]/, 1)[0]?.replace(/^["']|["']$/g, '').trim();
      if (firstCell && /^[a-zA-Z]{5,16}$/.test(firstCell)) {
        pushIfClean(firstCell);
        if (unique.length >= limit) return unique;
      }
    }
  }

  if (unique.length < limit) {
    for (const w of extractCandidateWordsFromText(content, limit)) {
      pushIfClean(w);
      if (unique.length >= limit) break;
    }
  }

  return unique;
}

interface GithubContentEntry {
  name?: string;
  type?: string;
  size?: number;
  download_url?: string | null;
}

function scoreLexiconFile(entry: GithubContentEntry): number {
  if (entry.type !== 'file' || !entry.name || !entry.download_url) return -1;
  if (!entry.download_url.startsWith('https://raw.githubusercontent.com/')) return -1;
  if (typeof entry.size === 'number' && entry.size > 600_000) return -1;

  const lower = entry.name.toLowerCase();
  if (IGNORED_REPO_DATA_FILES.has(lower)) return -1;
  if (!/\.(txt|csv|json)$/.test(lower)) return -1;

  let score = 1;
  if (/(ielts|vocab|word|dict|lexicon|academic|toefl|gre|cet|core)/.test(lower)) {
    score += 10;
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) score += 2;
  return score;
}

async function handleGithubSearch(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; body: unknown }> {
  const safeQuery = (query.trim() || 'ielts vocabulary json OR csv').slice(
    0,
    MAX_GITHUB_QUERY_LENGTH,
  );
  const searchUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    safeQuery,
  )}&sort=stars&order=desc&per_page=8`;

  try {
    const res = await fetchWithTimeout(
      searchUrl,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': USER_AGENT,
        },
      },
      GITHUB_TIMEOUT_MS,
      fetchImpl,
    );

    if (res.status === 403 || res.status === 429) {
      return {
        status: 429,
        body: {
          error: 'GitHub API 触发速率限制（未认证请求约 10 次/分钟），请稍后再试',
          rateLimited: true,
        },
      };
    }

    if (!res.ok) {
      return {
        status: 502,
        body: {
          error: `GitHub 检索接口返回 HTTP ${res.status}`,
        },
      };
    }

    const payload = (await res.json()) as {
      items?: Array<{
        full_name?: string;
        description?: string | null;
        html_url?: string;
        stargazers_count?: number;
        language?: string | null;
        updated_at?: string;
        default_branch?: string;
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

    // Prefer real IELTS/academic lexicon files (.txt/.csv/.json) inside top 2 matched repos,
    // then fall back to clean README extraction if needed.
    for (const item of items.slice(0, 2)) {
      const fullName = item.full_name ?? '';
      if (!SAFE_REPO_FULL_NAME_REGEX.test(fullName)) continue;

      let repoWordCount = 0;
      try {
        const contentsRes = await fetchWithTimeout(
          `https://api.github.com/repos/${fullName}/contents`,
          {
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': USER_AGENT,
            },
          },
          3500,
          fetchImpl,
        );
        if (contentsRes.ok) {
          const entries = (await contentsRes.json()) as GithubContentEntry[];
          if (Array.isArray(entries)) {
            const bestFile = entries
              .map((entry) => ({ entry, score: scoreLexiconFile(entry) }))
              .filter((x) => x.score > 0)
              .sort((a, b) => b.score - a.score)[0]?.entry;

            if (bestFile?.download_url && bestFile.name) {
              const fileRes = await fetchWithTimeout(
                bestFile.download_url,
                { headers: { 'User-Agent': USER_AGENT } },
                4000,
                fetchImpl,
              );
              if (fileRes.ok) {
                const rawFileText = (await fileRes.text()).slice(0, 24000);
                const extracted = extractWordsFromLexiconFile(rawFileText, bestFile.name, 10);
                for (const w of extracted) {
                  if (seenWords.has(w)) continue;
                  seenWords.add(w);
                  repoWordCount += 1;
                  candidates.push({
                    word: w,
                    sourceRepo: fullName,
                    sourceUrl: item.html_url ?? `https://github.com/${fullName}`,
                    snippet: `词表文件：${bestFile.name}`,
                    extractedFrom: 'repo_file',
                  });
                }
              }
            }
          }
        }
      } catch {
        // Non-fatal contents/file fetch failure
      }

      if (repoWordCount < 6) {
        try {
          const readmeRes = await fetchWithTimeout(
            `https://api.github.com/repos/${fullName}/readme`,
            {
              headers: {
                Accept: 'application/vnd.github.raw+json',
                'User-Agent': USER_AGENT,
              },
            },
            4000,
            fetchImpl,
          );
          if (readmeRes.ok) {
            const rawText = (await readmeRes.text()).slice(0, 18000);
            const extracted = extractCandidateWordsFromText(rawText, 10 - repoWordCount);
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
          // README fetch failure on individual repo is non-fatal
        }
      }
    }

    const result: GithubSearchResponse = {
      query: safeQuery,
      repos,
      candidates,
      fetchedAt: new Date().toISOString(),
      warning:
        candidates.length === 0 && repos.length > 0
          ? '已检索到相关仓库，但未从仓库词表文件或 README 中提取到干净英文候选词，请尝试其他关键词或直接手动核验单词'
          : undefined,
    };
    return { status: 200, body: result };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'GitHub API 请求超时，请检查网络连接'
        : err instanceof Error
          ? `无法连接 GitHub API：${err.message}`
          : '无法连接 GitHub API';
    return {
      status: 502,
      body: { error: message },
    };
  }
}

async function handleVerifyWord(
  rawWord: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; body: unknown }> {
  const trimmed = rawWord.trim();
  if (!trimmed || !VALID_WORD_REGEX.test(trimmed)) {
    return {
      status: 400,
      body: { error: '请提供有效的英文单词参数 word' },
    };
  }
  const normalized = trimmed.toLowerCase();

  const sources = await Promise.all([
    queryFreeDictionary(normalized, fetchImpl),
    queryWiktionary(normalized, fetchImpl),
    queryDatamuse(normalized, fetchImpl),
  ]);

  const freeDict = sources[0];
  const wiktionary = sources[1];
  const hasAnyIpa = Boolean(
    freeDict.ukPhonetic || freeDict.usPhonetic || wiktionary.ukPhonetic || wiktionary.usPhonetic,
  );
  if (!hasAnyIpa && wiktionary.ok && wiktionary.wordFound) {
    const fallbackIpa = await queryWiktionaryHtmlIpaFallback(normalized, fetchImpl);
    if (fallbackIpa.ukPhonetic) wiktionary.ukPhonetic = fallbackIpa.ukPhonetic;
    if (fallbackIpa.usPhonetic) wiktionary.usPhonetic = fallbackIpa.usPhonetic;
  }

  return {
    status: 200,
    body: mergeVerificationResults(normalized, sources),
  };
}

export interface MiddlewareReq {
  url?: string;
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

export interface MiddlewareRes {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(chunk?: string): void;
}

function sendJson(res: MiddlewareRes, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function hasValidPipelineHeader(headers?: Record<string, string | string[] | undefined>): boolean {
  if (!headers) return false;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === PIPELINE_HEADER_NAME) {
      if (Array.isArray(value)) {
        return value.some((v) => v.trim().toLowerCase() === PIPELINE_HEADER_VALUE);
      }
      return typeof value === 'string' && value.trim().toLowerCase() === PIPELINE_HEADER_VALUE;
    }
  }
  return false;
}

export function createAdminMiddleware(
  fetchImpl: typeof fetch = fetch,
): (req: MiddlewareReq, res: MiddlewareRes, next: () => void) => void {
  return (req, res, next) => {
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith('/api/admin/')) {
      next();
      return;
    }

    if (req.method && req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const parsedUrl = new URL(rawUrl, 'http://localhost');
    if (
      parsedUrl.pathname !== '/api/admin/github-search' &&
      parsedUrl.pathname !== '/api/admin/verify-word'
    ) {
      next();
      return;
    }

    if (!hasValidPipelineHeader(req.headers)) {
      sendJson(res, 403, {
        error: '后台发布管线未开启，拒绝访问（需要请求头 X-OpenDict-Pipeline: enabled）',
      });
      return;
    }

    if (parsedUrl.pathname === '/api/admin/github-search') {
      const q = (parsedUrl.searchParams.get('q') ?? '').trim().slice(0, MAX_GITHUB_QUERY_LENGTH);
      void handleGithubSearch(q, fetchImpl)
        .then(({ status, body }) => sendJson(res, status, body))
        .catch((err) =>
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'GitHub 检索服务异常',
          }),
        );
      return;
    }

    if (parsedUrl.pathname === '/api/admin/verify-word') {
      const word = parsedUrl.searchParams.get('word') ?? '';
      void handleVerifyWord(word, fetchImpl)
        .then(({ status, body }) => sendJson(res, status, body))
        .catch((err) =>
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : '多源事实验证服务异常',
          }),
        );
      return;
    }

    next();
  };
}

function attachAdminRoutes(middlewares: {
  use: (fn: (req: MiddlewareReq, res: MiddlewareRes, next: () => void) => void) => void;
}): void {
  middlewares.use(createAdminMiddleware());
}

export function publishPipelinePlugin(): Plugin {
  return {
    name: 'opendict-publish-pipeline',
    configureServer(server) {
      attachAdminRoutes(server.middlewares);
    },
    configurePreviewServer(server) {
      attachAdminRoutes(server.middlewares);
    },
  };
}
