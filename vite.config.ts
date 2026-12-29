import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { publishPipelinePlugin } from './server/publishPipelinePlugin';
import {
  LOCAL_CONFIG_FILENAME,
  localConfigPlugin,
  sanitizeLocalConfigPayload,
  type LocalConfigPayload,
} from './server/localConfigPlugin';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string;
};
const APP_VERSION = pkg.version ?? '1.1.0';

function hasEmbeddedAiConfig(payload: LocalConfigPayload): boolean {
  const ai = payload.ai;
  if (!ai) return false;
  if (ai.provider === 'ollama' && Boolean(ai.baseUrl?.trim()) && Boolean(ai.model?.trim())) {
    return true;
  }
  if (typeof ai.apiKey === 'string' && ai.apiKey.trim().length > 0) return true;
  if (typeof ai.fallback?.apiKey === 'string' && ai.fallback.apiKey.trim().length > 0) {
    return true;
  }
  if (ai.providerKeys && typeof ai.providerKeys === 'object') {
    return Object.values(ai.providerKeys).some(
      (v) => typeof v === 'string' && v.trim().length > 0,
    );
  }
  return false;
}

/**
 * Strictly opt-in local personal build embedding:
 * ONLY active when `OPENDICT_EMBED_LOCAL_CONFIG=1` is explicitly passed.
 * Default public / CI / GitHub Release builds ALWAYS embed `null`.
 */
function loadOptInEmbeddedLocalConfig(): LocalConfigPayload | null {
  if (process.env.OPENDICT_EMBED_LOCAL_CONFIG !== '1') {
    return null;
  }
  const configPath = process.env.OPENDICT_LOCAL_CONFIG_PATH
    ? path.resolve(process.env.OPENDICT_LOCAL_CONFIG_PATH)
    : path.resolve(process.cwd(), LOCAL_CONFIG_FILENAME);

  if (!existsSync(configPath)) {
    throw new Error(
      `OPENDICT_EMBED_LOCAL_CONFIG=1 requires ${configPath}, but the file was not found.`,
    );
  }

  const parsed: unknown = JSON.parse(readFileSync(configPath, 'utf8'));
  const sanitized = sanitizeLocalConfigPayload(parsed);
  if (!hasEmbeddedAiConfig(sanitized)) {
    throw new Error(
      `${configPath} does not contain a configured AI provider/API key to embed.`,
    );
  }

  // Embed only personal AI config (and optional enabled cloudSync); never embed issuedInvites list
  const embedded: LocalConfigPayload = {};
  if (sanitized.ai) {
    embedded.ai = sanitized.ai;
  }
  if (sanitized.cloudSync?.enabled && sanitized.cloudSync.token?.trim()) {
    embedded.cloudSync = {
      ...sanitized.cloudSync,
      lastSyncError: undefined,
    };
  }
  return embedded;
}

const EMBEDDED_LOCAL_CONFIG = loadOptInEmbeddedLocalConfig();

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' https://dict.youdao.com https://fanyi.baidu.com https://translate.google.com blob: data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; worker-src 'self';";

function strictCspPlugin(): Plugin {
  const cspMetaTag = `<meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`;
  return {
    name: 'opendict-strict-csp',
    apply: 'build',
    transformIndexHtml(html) {
      if (html.includes('<meta charset="UTF-8" />')) {
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${cspMetaTag}`);
      }
      return html.replace('<head>', `<head>\n    ${cspMetaTag}`);
    },
  };
}

function swPrecachePlugin(): Plugin {
  return {
    name: 'opendict-sw-precache',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      const assetsDir = path.join(distDir, 'assets');
      if (!existsSync(swPath) || !existsSync(assetsDir)) return;

      const assetFiles = readdirSync(assetsDir)
        .filter((name) => /\.(js|css)$/.test(name))
        .sort()
        .map((name) => `./assets/${name}`);

      const hash = createHash('sha256')
        .update(`${APP_VERSION}:${assetFiles.join(',')}`)
        .digest('hex')
        .slice(0, 8);

      let swContent = readFileSync(swPath, 'utf8');
      swContent = swContent.replace(
        /const CACHE_NAME = ['"][^'"]+['"];/,
        `const CACHE_NAME = 'opendict-pwa-v7-${hash}';`,
      );
      swContent = swContent.replace(
        /\/\*__PRECACHE_BUILD_ASSETS__\*\/\s*\[\]/,
        JSON.stringify(assetFiles),
      );
      writeFileSync(swPath, swContent, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __EMBEDDED_LOCAL_CONFIG__: JSON.stringify(EMBEDDED_LOCAL_CONFIG),
  },
  plugins: [
    react(),
    tailwindcss(),
    publishPipelinePlugin(),
    localConfigPlugin(),
    strictCspPlugin(),
    swPrecachePlugin(),
  ],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
});
