/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const FALLBACK_START = '<!-- boot-fallback:start -->';
const FALLBACK_END = '<!-- boot-fallback:end -->';

/**
 * index.html carries a fallback for someone who opens that file directly: "this is
 * the development entry point, open estimator.html". The build inlines index.html
 * into estimator.html, message included, so a user whose estimator failed to start
 * was told to open the file they already had open. In a build, the text between the
 * two markers is replaced with src/ui/boot-fallback.html, which says the estimator
 * could not start and hands back the saved data.
 *
 * Done here, not as a manual step, so a build cannot ship the wrong message; a
 * missing marker fails the build for the same reason.
 */
function productionBootFallback(): Plugin {
  return {
    name: 'production-boot-fallback',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const start = html.indexOf(FALLBACK_START);
        const end = html.indexOf(FALLBACK_END);
        if (start < 0 || end < start) {
          throw new Error(
            `index.html must keep "${FALLBACK_START}" and "${FALLBACK_END}" around the dev-only fallback message: the build replaces what is between them.`,
          );
        }
        const fallback = readFileSync(
          fileURLToPath(new URL('./src/ui/boot-fallback.html', import.meta.url)),
          'utf-8',
        );
        return html.slice(0, start) + fallback + html.slice(end + FALLBACK_END.length);
      },
    },
  };
}

// Single-file build: everything (JS, CSS, catalog data) is inlined into one
// HTML file so the app works when opened directly from disk (file://).
export default defineConfig({
  plugins: [react(), productionBootFallback(), viteSingleFile()],
  base: './',
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 8000,
  },
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  test: {
    // The jsdom suites import the whole app in a beforeAll. With one worker per
    // test file, on a busy machine that import alone outlasts vitest's defaults
    // (10 s per hook, 5 s per test) and fails suites that have nothing wrong.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
