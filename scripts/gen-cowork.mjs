// npm run gen:cowork — rewrites the generated parts of the Cowork skill's references
// (see scripts/cowork-refs.ts for what and why). `--check` only reports.
//
// The generator is TypeScript that imports the app's source, so it is loaded through
// Vite's module runner: the toolchain the repo already has, instead of a second
// TypeScript runtime as a dependency.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, createServerModuleRunner } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const refDir = join(root, 'cowork', 'skills', 'd365-cost-estimate', 'references');
const check = process.argv.includes('--check');

// configFile: false — the app's plugins (React, single-file) have no part in this,
// and a half-edited vite.config.ts should not be able to break the generator.
const server = await createServer({
  configFile: false,
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});

let stale;
try {
  const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });
  const { syncCoworkRefs } = await runner.import('/scripts/cowork-refs.ts');
  stale = syncCoworkRefs(refDir, !check);
  await runner.close();
} finally {
  await server.close();
}

if (stale.length === 0) {
  console.log('Cowork references are up to date.');
} else if (check) {
  console.error(`Out of date: ${stale.join(', ')}. Run npm run gen:cowork.`);
  process.exitCode = 1;
} else {
  console.log(`Updated ${stale.join(', ')}.`);
}
