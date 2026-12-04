// npm run verify — what CI would check, run locally (there is deliberately no CI):
// the types, the tests, and that the committed estimator.html is a build of the
// current source. scripts/hooks/pre-push runs it before every push.
//
// The build goes to a temporary directory outside the repository. It never touches
// ./estimator.html or dist/: verifying must not change what is being verified.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { BUILD_DATE_PLACEHOLDER, compareBuilds } from './build-compare.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const committedPath = join(root, 'estimator.html');

function fail(message) {
  console.error(`\nverify: ${message}`);
  process.exit(1);
}

function step(label, command) {
  console.log(`\nverify: ${label}`);
  // shell: npx is a .cmd shim on Windows, which spawn cannot start directly.
  const run = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true });
  if (run.status !== 0) fail(`${label} failed.`);
}

step('type-check', 'npx tsc --noEmit');
step('tests', 'npx vitest run');

console.log('\nverify: fresh build → comparing with estimator.html');
if (!existsSync(committedPath)) fail('estimator.html is missing: run npm run build and commit it');

const outDir = mkdtempSync(join(tmpdir(), 'estimator-verify-'));
let fresh;
try {
  // The project's own vite.config.ts, with two things overridden: where the output
  // goes, and the build date, replaced by a placeholder so the comparison knows
  // exactly which characters are the date (see build-compare.mjs).
  await build({
    root,
    logLevel: 'warn',
    define: { __BUILD_DATE__: JSON.stringify(BUILD_DATE_PLACEHOLDER) },
    build: { outDir, emptyOutDir: true },
  });
  fresh = readFileSync(join(outDir, 'index.html'), 'utf-8');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

// Without the placeholder the build date was not overridden, and a date-for-date
// comparison would call every build older than today stale.
if (!fresh.includes(BUILD_DATE_PLACEHOLDER)) {
  fail(
    'the fresh build does not contain the build-date placeholder, so it cannot be compared.\n' +
      'vite.config.ts no longer defines __BUILD_DATE__ the way scripts/verify.mjs overrides it; update one of them.',
  );
}

const result = compareBuilds(readFileSync(committedPath, 'utf-8'), fresh);
if (!result.same) {
  fail(`estimator.html is stale: run npm run build and commit it\n${result.reason}`);
}
console.log(`verify: OK — estimator.html (built ${result.builtOn}) matches a fresh build of src/.`);
