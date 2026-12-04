import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';

// A real production build, written to a scratch directory outside the repo (never
// to dist/ or estimator.html), to check what only the build decides: which boot
// fallback ships. index.html's "Development entry point … open estimator.html" used
// to be inlined into estimator.html itself, so a user whose estimator failed to
// start was told to open the file they already had open.

const root = join(__dirname, '..', '..');
let outDir: string;
let html: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'estimator-build-'));
  await build({
    root,
    configFile: join(root, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true },
  });
  html = readFileSync(join(outDir, 'index.html'), 'utf-8');
}, 180_000);

afterAll(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

// Asserted as booleans: a failed `expect(html).toContain(…)` prints all 1.9 MB of it.
const has = (text: string) => html.includes(text);

describe('production build', () => {
  it('is still one self-contained file', () => {
    // The app is imported dynamically (src/main.tsx); it must be inlined, not split
    // into a chunk a file:// page could not fetch.
    expect(readdirSync(outDir)).toEqual(['index.html']);
    expect(html.length).toBeGreaterThan(500_000);
  });

  it('carries the "could not start" fallback with its recovery actions', () => {
    const start = html.indexOf('id="boot-fallback"');
    expect(start).toBeGreaterThan(0);
    const block = html.slice(start, html.indexOf('</script>', start));
    expect(block.length).toBeLessThan(20_000);
    expect(block).toContain('The estimator could not start');
    expect(block).toContain('Nothing has been deleted');
    for (const id of ['boot-downloads', 'boot-reload', 'boot-discard-customizations', 'boot-new-estimate']) {
      expect(block, id).toContain(`id="${id}"`);
    }
    // The recovery script is there in full, as plain inline script.
    expect(block).toContain("'d365-estimator.estimate'");
    expect(block).toContain("'d365-estimator.config-overrides'");
    expect(block).toContain('window.location.reload()');
  });

  it('does not carry the dev entry message', () => {
    for (const devOnly of [
      'Development entry point',
      'This file is the Vite entry',
      'To work on the source',
      'boot-fallback:start',
      'boot-fallback:end',
    ]) {
      expect(has(devOnly), devOnly).toBe(false);
    }
  });

  it('still reveals the fallback only after the page has loaded', () => {
    expect(has("window.addEventListener('load'")).toBe(true);
    expect(has("document.getElementById('boot-fallback')")).toBe(true);
  });
});
