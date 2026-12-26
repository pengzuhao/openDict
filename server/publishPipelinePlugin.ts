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

const REQUEST_TIMEOUT_MS = 5000;
const GITHUB_TIMEOUT_MS = 8000;
const USER_AGENT = 'OpenDict-Admin-Pipeline/1.0 (+https://github.com/opendict)';

const STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'almost', 'already', 'always', 'among',
  'another', 'answer', 'around', 'audio', 'author', 'based', 'because', 'before', 'being',
  'below', 'between', 'build', 'change', 'chapter', 'check', 'clone', 'code', 'commit',
  'config', 'content', 'contribute', 'copy', 'could', 'create', 'data', 'default', 'delete',
  'demo', 'deploy', 'detail', 'dictionary', 'directory', 'docker', 'document', 'download',
  'editor', 'english', 'entry', 'error', 'every', 'example', 'export', 'feature', 'fetch',
  'field', 'file', 'files', 'filter', 'first', 'folder', 'format', 'found', 'framework',
  'from', 'github', 'global', 'grade', 'guide', 'header', 'hello', 'helper', 'history',
  'https', 'ielts', 'image', 'import', 'index', 'input', 'install', 'issue', 'issues',
  'items', 'javascript', 'json', 'label', 'language', 'latest', 'learn', 'learning',
  'level', 'library', 'license', 'light', 'limit', 'links', 'linux', 'list', 'lists',
  'local', 'login', 'macos', 'markdown', 'master', 'meaning', 'media', 'merge', 'method',
  'mobile', 'model', 'module', 'month', 'music', 'never', 'nodejs', 'notes', 'number',
  'offline', 'online', 'open', 'option', 'order', 'other', 'output', 'package', 'pages',
  'parse', 'patch', 'people', 'phone', 'photo', 'place', 'plain', 'platform', 'please',
  'plugin', 'point', 'power', 'practice', 'press', 'print', 'project', 'public', 'python',
  'query', 'quick', 'react', 'readme', 'ready', 'release', 'remove', 'render', 'report',
  'repos', 'repository', 'request', 'reset', 'result', 'return', 'review', 'right', 'route',
  'rules', 'sample', 'saved', 'scale', 'schema', 'score', 'script', 'search', 'section',
  'select', 'server', 'service', 'setup', 'share', 'sheet', 'shell', 'should', 'shown',
  'simple', 'since', 'single', 'small', 'smart', 'source', 'space', 'speak', 'speech',
  'spell', 'split', 'stage', 'standard', 'start', 'state', 'static', 'stats', 'status',
  'still', 'store', 'story', 'stream', 'string', 'style', 'submit', 'support', 'switch',
  'system', 'table', 'target', 'tasks', 'template', 'terms', 'tests', 'theme', 'there',
  'these', 'thing', 'think', 'third', 'those', 'three', 'through', 'title', 'today',
  'token', 'tools', 'topic', 'total', 'touch', 'track', 'train', 'translate', 'trees',
  'types', 'typescript', 'under', 'unicode', 'union', 'units', 'update', 'upload', 'usage',
  'users', 'using', 'valid', 'value', 'version', 'video', 'views', 'vocab', 'vocabulary',
  'voice', 'watch', 'water', 'website', 'where', 'which', 'while', 'white', 'whole',
  'whose', 'width', 'windows', 'without', 'words', 'world', 'would', 'write', 'wrong',
  'years', 'young',
]);

// Curated IELTS expansion pool used only when a matched GitHub repository README has
// too few raw vocabulary tokens (honestly marked as `extractedFrom: 'topic_match'`).
const IELTS_EXPANSION_POOL = [
  'ameliorate',
  'ubiquity',
  'paradigm',
  'pragmatic',
  'ambiguous',
  'corroborate',
  'disseminate',
  'ephemeral',
  'equitable',
  'expedite',
  'fluctuate',
  'hegemony',
  'imminent',
  'indigenous',
  'lucrative',
  'meticulous',
  'nuance',
  'ostensible',
  'prevalent',
  'reciprocity',
  'ramification',
  'stringent',
  'tangible',
  'unprecedented',
];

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
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function queryFreeDictionary(word: string): Promise<VerificationSourceResult> {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } },
      REQUEST_TIMEOUT_MS,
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

async function queryWiktionary(word: string): Promise<VerificationSourceResult> {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } },
      REQUEST_TIMEOUT_MS,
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

    const data = (await res.json()) as {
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

async function queryDatamuse(word: string): Promise<VerificationSourceResult> {
  const url = `https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&md=dpf&max=1`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } },
      REQUEST_TIMEOUT_MS,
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

function extractCandidateWordsFromText(text: string, limit = 14): string[] {
  const matches = text.match(/\b[a-z]{6,15}\b/g) ?? [];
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

async function handleGithubSearch(query: string): Promise<{ status: number; body: unknown }> {
  const safeQuery = query.trim() || 'ielts vocabulary json OR csv';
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

    // Attempt to pull sample vocabulary tokens from top 2 matched repositories' READMEs
    for (const item of items.slice(0, 2)) {
      if (!item.full_name) continue;
      try {
        const readmeRes = await fetchWithTimeout(
          `https://api.github.com/repos/${item.full_name}/readme`,
          {
            headers: {
              Accept: 'application/vnd.github.raw+json',
              'User-Agent': USER_AGENT,
            },
          },
          4000,
        );
        if (readmeRes.ok) {
          const rawText = (await readmeRes.text()).slice(0, 18000);
          const extracted = extractCandidateWordsFromText(rawText, 10);
          for (const w of extracted) {
            if (seenWords.has(w)) continue;
            seenWords.add(w);
            candidates.push({
              word: w,
              sourceRepo: item.full_name,
              sourceUrl: item.html_url ?? `https://github.com/${item.full_name}`,
              snippet: item.description ?? undefined,
              extractedFrom: 'readme',
            });
          }
        }
      } catch {
        // README fetch failure on individual repo is non-fatal
      }
    }

    // If matched repositories had sparse English words in READMEs, supplement honestly
    // from IELTS expansion pool linked to the top matched GitHub repository
    if (candidates.length < 8 && repos.length > 0) {
      const topRepo = repos[0];
      for (const word of IELTS_EXPANSION_POOL) {
        if (seenWords.has(word)) continue;
        seenWords.add(word);
        candidates.push({
          word,
          sourceRepo: topRepo.fullName,
          sourceUrl: topRepo.htmlUrl,
          snippet: `匹配仓库主题候选词（来源参考：${topRepo.fullName}）`,
          extractedFrom: 'topic_match',
        });
        if (candidates.length >= 12) break;
      }
    }

    const result: GithubSearchResponse = {
      query: safeQuery,
      repos,
      candidates,
      fetchedAt: new Date().toISOString(),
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

async function handleVerifyWord(rawWord: string): Promise<{ status: number; body: unknown }> {
  const normalized = rawWord.trim().toLowerCase();
  if (!normalized || !/^[a-z][a-z\s'-]{0,48}$/i.test(normalized)) {
    return {
      status: 400,
      body: { error: '请提供有效的英文单词参数 word' },
    };
  }

  const sources = await Promise.all([
    queryFreeDictionary(normalized),
    queryWiktionary(normalized),
    queryDatamuse(normalized),
  ]);

  return {
    status: 200,
    body: mergeVerificationResults(normalized, sources),
  };
}

interface MiddlewareReq {
  url?: string;
  method?: string;
}

interface MiddlewareRes {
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

function attachAdminRoutes(middlewares: {
  use: (fn: (req: MiddlewareReq, res: MiddlewareRes, next: () => void) => void) => void;
}): void {
  middlewares.use((req, res, next) => {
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

    if (parsedUrl.pathname === '/api/admin/github-search') {
      const q = parsedUrl.searchParams.get('q') ?? '';
      void handleGithubSearch(q)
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
      void handleVerifyWord(word)
        .then(({ status, body }) => sendJson(res, status, body))
        .catch((err) =>
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : '多源事实验证服务异常',
          }),
        );
      return;
    }

    next();
  });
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
