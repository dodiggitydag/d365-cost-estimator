// Distribution-channel check, run by scripts/hooks/pre-push (and by hand with
// `node scripts/check-channels.mjs [<base-ref>]`).
//
// The estimator ships through three channels (CLAUDE.md -> "Distribution channels"):
//   1. estimator.html             the app itself
//   2. the Copilot Cowork skill   cowork/build-skill-zip.ps1 -> uploaded by hand
//   3. the Claude Code plugin     .claude-plugin/ + cowork/skills/, installed from GitHub
// Channels 2 and 3 carry the same skill folder. This script looks at what the push
// changes and:
//   - REFUSES the push when the skill folder or estimator.html changed but the plugin
//     version in .claude-plugin/plugin.json did not (plugin users would not get it);
//   - WARNS when the estimate contract or a catalog changed but the skill did not
//     (the hand-written skill prose may now be wrong);
//   - REMINDS that the Cowork zip must be rebuilt and re-uploaded by hand.
//
// Input: git's pre-push lines on stdin ("<local ref> <local sha> <remote ref> <remote sha>"),
// or a base ref as the first argument. Skip with `git push --no-verify`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZERO = /^0+$/;
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function ranges() {
  if (process.argv[2]) return [[process.argv[2], 'HEAD']];
  let stdin = '';
  try {
    stdin = readFileSync(0, 'utf8');
  } catch {
    /* no stdin */
  }
  const out = [];
  for (const line of stdin.split(/\r?\n/)) {
    const [, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO.test(localSha)) continue; // deleting a branch
    if (!remoteSha || ZERO.test(remoteSha)) {
      // New branch: compare with the remote default branch, if known.
      try {
        out.push([git('merge-base', localSha, 'origin/HEAD'), localSha]);
      } catch {
        /* nothing to compare with */
      }
    } else {
      out.push([remoteSha, localSha]);
    }
  }
  return out;
}

function pluginVersion(rev) {
  try {
    return JSON.parse(git('show', `${rev}:.claude-plugin/plugin.json`)).version ?? null;
  } catch {
    return null;
  }
}

const isContract = (p) =>
  p === 'src/model/schemas.ts' || p === 'src/model/estimate.ts' || p.startsWith('src/catalog/');
const isSkill = (p) => p.startsWith('cowork/skills/');

let refuse = false;
for (const [base, head] of ranges()) {
  let files;
  try {
    files = git('diff', '--name-only', `${base}..${head}`).split('\n').filter(Boolean);
  } catch {
    continue; // base not available locally
  }
  if (!files.length) continue;

  const skill = files.some(isSkill);
  const contract = files.some(isContract);
  const app = files.includes('estimator.html');
  const versionBumped = pluginVersion(base) !== pluginVersion(head);

  if ((skill || app) && !versionBumped && pluginVersion(head) !== null) {
    refuse = true;
    console.error(
      `check-channels: ${skill ? 'cowork/skills/' : 'estimator.html'} changed but the version in ` +
        `.claude-plugin/plugin.json did not (still ${pluginVersion(head)}).\n` +
        '  Claude Code plugin users only receive an update when that version changes.\n' +
        '  Bump it (and metadata.version in SKILL.md to match), commit, and push again.',
    );
  }
  if (contract && !skill) {
    console.warn(
      'check-channels: warning: the estimate contract or a catalog changed, the skill did not.\n' +
        '  `npm test` already proves the generated references are current; check the hand-written\n' +
        '  prose in cowork/skills/d365-cost-estimate/ against the sync table in cowork/README.md.',
    );
  }
  if (skill || app) {
    console.warn(
      'check-channels: reminder: Cowork does not update itself. After this push, run\n' +
        '  cowork/build-skill-zip.ps1, delete the old skill in Cowork, upload the new zip, and Re-share.',
    );
  }
}
process.exit(refuse ? 1 : 0);
