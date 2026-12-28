import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { publishPipelinePlugin } from './server/publishPipelinePlugin';
import { localConfigPlugin } from './server/localConfigPlugin';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string;
};
const APP_VERSION = pkg.version ?? '1.1.0';

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' https://dict.youdao.com blob: data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; worker-src 'self';";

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

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  plugins: [react(), tailwindcss(), publishPipelinePlugin(), localConfigPlugin(), strictCspPlugin()],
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
