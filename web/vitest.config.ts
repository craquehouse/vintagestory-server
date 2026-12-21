/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'fs';
import path from 'path';

const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as {
  version: string;
};

export default defineConfig({
  plugins: [react()],
  // Same as vite.config.ts, so components can render the version under test
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    environment: 'jsdom',
    // One jsdom per worker instead of per file; each file still gets its own module graph (Story 20.2)
    pool: 'vmThreads',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    css: true,
    exclude: ['**/node_modules/**', '**/e2e/**'],
    // The default reporter everywhere (VSS-cm1p). Vitest picks the minimal reporter when it
    // detects an AI agent (AI_AGENT, CLAUDECODE and the like, through std-env's isAgent), and
    // that one hides the console output of passing tests, so a React act(...) warning never
    // showed in an agent's run. The default reporter shows it in every environment; on GitHub
    // Actions the github-actions reporter is added, as Vitest's own default does.
    reporters: process.env.GITHUB_ACTIONS === 'true' ? ['default', 'github-actions'] : ['default'],
    // Suppress known false-positive warnings from third-party libraries
    onConsoleLog(log) {
      // Radix UI's Presence component triggers act() warnings due to internal animations
      if (log.includes('An update to Presence inside a test was not wrapped in act')) {
        return false;
      }
      // Recharts ResponsiveContainer can't measure dimensions in JSDOM since
      // getBoundingClientRect returns 0. Visual testing via Playwright instead.
      if (
        log.includes('width') &&
        log.includes('height') &&
        log.includes('chart should be greater than 0')
      ) {
        return false;
      }
      return true;
    },
    env: {
      LOCALSTORAGE_FILE: '/tmp/localStorage.json',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
});
