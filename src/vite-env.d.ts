/// <reference types="vite/client" />

import type { LocalConfigPayload } from './core/localConfigSync';

declare global {
  const __APP_VERSION__: string;
  const __EMBEDDED_LOCAL_CONFIG__: LocalConfigPayload | null;
}

export {};
