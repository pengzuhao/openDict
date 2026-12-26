import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.opendict.app',
  appName: 'openDict',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
