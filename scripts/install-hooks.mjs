// npm run hooks:install — points this clone's git at the tracked hooks in
// scripts/hooks, so `git push` runs `npm run verify` first. A setting of the local
// clone only (.git/config); nothing is copied, so the hooks update with the repository.
import { execFileSync } from 'node:child_process';
import { chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Git only runs a hook that is executable. The mode is tracked, but a checkout made
// with core.fileMode=false (or an unzipped copy) can lose it. No effect on Windows,
// where Git runs hooks through its own sh regardless.
chmodSync(join(root, 'scripts', 'hooks', 'pre-push'), 0o755);

execFileSync('git', ['config', '--local', 'core.hooksPath', 'scripts/hooks'], {
  cwd: root,
  stdio: 'inherit',
});
console.log('Hooks installed: git push now runs npm run verify (scripts/hooks/pre-push).');
console.log('To remove: git config --local --unset core.hooksPath');
