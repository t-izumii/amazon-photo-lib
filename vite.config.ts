/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './src/manifest.ts';

export default defineConfig({
  plugins: [preact(), crx({ manifest })],
  build: { target: 'chrome120', sourcemap: false },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
  },
});
