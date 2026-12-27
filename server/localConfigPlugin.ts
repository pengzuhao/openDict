import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import type {
  AiProviderConfig,
  CloudSyncConfig,
  InviteRevocationSettings,
  IssuedInviteRecord,
} from '../src/types';

export const LOCAL_CONFIG_ENDPOINT = '/api/local-config';
export const LOCAL_CONFIG_FILENAME = 'opendict.local.json';
export const LOCAL_CONFIG_HEADER_NAME = 'x-opendict-local-config';
export const LOCAL_CONFIG_HEADER_VALUE = '1';
export const MAX_LOCAL_CONFIG_BYTES = 256 * 1024;

export interface LocalConfigPayload {
  ai?: AiProviderConfig;
  cloudSync?: CloudSyncConfig;
  issuedInvites?: IssuedInviteRecord[];
  inviteRevocation?: InviteRevocationSettings;
}

export interface LocalConfigDiskSchema extends LocalConfigPayload {
  version: 1;
  updatedAt: string;
}

export interface LocalConfigMiddlewareReq {
  url?: string;
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  on?: IncomingMessage['on'];
  destroy?: () => void;
  /** Optional raw body string for unit testing without an HTTP stream */
  rawBody?: string;
}

export interface LocalConfigMiddlewareRes {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(chunk?: string): void;
}

function sendJson(res: LocalConfigMiddlewareRes, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      if (Array.isArray(value)) return value[0];
      return value;
    }
  }
  return undefined;
}

export function isLoopbackAddress(remoteAddress?: string): boolean {
  if (!remoteAddress) return false;
  const normalized = remoteAddress.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  );
}

export function isAllowedLocalOrigin(origin?: string): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

function isAllowedFetchSite(secFetchSite?: string): boolean {
  if (!secFetchSite) return true;
  const normalized = secFetchSite.trim().toLowerCase();
  return normalized === 'same-origin' || normalized === 'none';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function sanitizeLocalConfigPayload(raw: unknown): LocalConfigPayload {
  if (!isPlainObject(raw)) return {};
  const result: LocalConfigPayload = {};

  if (isPlainObject(raw.ai)) {
    result.ai = raw.ai as unknown as AiProviderConfig;
  }
  if (isPlainObject(raw.cloudSync)) {
    result.cloudSync = raw.cloudSync as unknown as CloudSyncConfig;
  }
  if (Array.isArray(raw.issuedInvites)) {
    result.issuedInvites = raw.issuedInvites.filter(isPlainObject) as unknown as IssuedInviteRecord[];
  }
  if (isPlainObject(raw.inviteRevocation)) {
    result.inviteRevocation = raw.inviteRevocation as unknown as InviteRevocationSettings;
  }
  return result;
}

function readRequestBody(req: LocalConfigMiddlewareReq): Promise<string> {
  if (typeof req.rawBody === 'string') {
    if (Buffer.byteLength(req.rawBody, 'utf8') > MAX_LOCAL_CONFIG_BYTES) {
      return Promise.reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
    }
    return Promise.resolve(req.rawBody);
  }
  if (!req.on) {
    return Promise.resolve('');
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on!('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_LOCAL_CONFIG_BYTES) {
        settled = true;
        req.destroy?.();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(buf);
    });

    req.on!('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on!('error', (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function writeLocalConfigAtomically(filePath: string, data: LocalConfigDiskSchema): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod failures on filesystems that don't support POSIX modes
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup failure
    }
    throw err;
  }
}

export interface LocalConfigMiddlewareOptions {
  filePath?: string;
}

export function createLocalConfigMiddleware(
  options: LocalConfigMiddlewareOptions = {},
): (req: LocalConfigMiddlewareReq, res: LocalConfigMiddlewareRes, next: () => void) => void {
  const resolvedPath =
    options.filePath ?? path.resolve(process.cwd(), LOCAL_CONFIG_FILENAME);
  const fileName = path.basename(resolvedPath);

  return (req, res, next) => {
    const rawUrl = req.url ?? '';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    if (parsedUrl.pathname !== LOCAL_CONFIG_ENDPOINT) {
      next();
      return;
    }

    // 1. Loopback-only check (protects keys when dev server binds 0.0.0.0 for LAN testing)
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      sendJson(res, 403, {
        error: '仅允许本机 localhost / 127.0.0.1 访问本地配置文件',
      });
      return;
    }

    // 2. Anti-CSRF guards: custom header + Origin + Sec-Fetch-Site
    const headerVal = getHeaderValue(req.headers, LOCAL_CONFIG_HEADER_NAME);
    if (headerVal?.trim() !== LOCAL_CONFIG_HEADER_VALUE) {
      sendJson(res, 403, {
        error: `缺少安全校验头（${LOCAL_CONFIG_HEADER_NAME}: ${LOCAL_CONFIG_HEADER_VALUE}）`,
      });
      return;
    }

    const origin = getHeaderValue(req.headers, 'origin');
    if (!isAllowedLocalOrigin(origin)) {
      sendJson(res, 403, { error: '拒绝跨源访问本地配置文件' });
      return;
    }

    const secFetchSite = getHeaderValue(req.headers, 'sec-fetch-site');
    if (!isAllowedFetchSite(secFetchSite)) {
      sendJson(res, 403, { error: '拒绝跨站请求访问本地配置文件' });
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
      if (!fs.existsSync(resolvedPath)) {
        sendJson(res, 200, {
          available: true,
          exists: false,
          fileName,
          updatedAt: null,
          config: null,
        });
        return;
      }

      try {
        const rawText = fs.readFileSync(resolvedPath, 'utf8');
        const parsed: unknown = JSON.parse(rawText);
        if (!isPlainObject(parsed)) {
          sendJson(res, 422, {
            available: true,
            exists: true,
            fileName,
            error: `${fileName} 顶层必须是 JSON 对象`,
          });
          return;
        }
        const config = sanitizeLocalConfigPayload(parsed);
        const updatedAt =
          typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
            ? parsed.updatedAt
            : null;
        sendJson(res, 200, {
          available: true,
          exists: true,
          fileName,
          updatedAt,
          config,
        });
      } catch (err) {
        sendJson(res, 422, {
          available: true,
          exists: true,
          fileName,
          error:
            err instanceof SyntaxError
              ? `${fileName} JSON 格式无效，请检查文件内容`
              : err instanceof Error
                ? err.message
                : `读取 ${fileName} 失败`,
        });
      }
      return;
    }

    if (method === 'PUT') {
      void readRequestBody(req)
        .then((bodyText) => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(bodyText);
          } catch {
            sendJson(res, 400, { error: '请求体不是合法 JSON' });
            return;
          }
          if (!isPlainObject(parsed)) {
            sendJson(res, 400, { error: '请求体必须是 JSON 对象' });
            return;
          }
          const sanitized = sanitizeLocalConfigPayload(parsed);
          const updatedAt = new Date().toISOString();
          const diskData: LocalConfigDiskSchema = {
            version: 1,
            updatedAt,
            ...sanitized,
          };
          writeLocalConfigAtomically(resolvedPath, diskData);
          sendJson(res, 200, {
            ok: true,
            fileName,
            updatedAt,
          });
        })
        .catch((err: Error & { statusCode?: number }) => {
          const status = err?.statusCode === 413 ? 413 : 500;
          sendJson(res, status, {
            error:
              status === 413
                ? `配置体积超过上限（${Math.round(MAX_LOCAL_CONFIG_BYTES / 1024)} KB）`
                : err instanceof Error
                  ? err.message
                  : `写入 ${fileName} 失败`,
          });
        });
      return;
    }

    sendJson(res, 405, { error: 'Method Not Allowed' });
  };
}

/**
 * Dev-server-only Vite plugin that persists personal BYOK AI keys, cloud sync token,
 * and issued invite records in a gitignored local file (`opendict.local.json`) so
 * clearing browser storage never loses local configuration.
 *
 * Intentionally NOT mounted in `configurePreviewServer` or production builds.
 */
export function localConfigPlugin(options: LocalConfigMiddlewareOptions = {}): Plugin {
  return {
    name: 'opendict-local-config',
    configureServer(server) {
      const middleware = createLocalConfigMiddleware(options);
      server.middlewares.use((req, res, next) => {
        middleware(req, res, next);
      });
    },
  };
}
