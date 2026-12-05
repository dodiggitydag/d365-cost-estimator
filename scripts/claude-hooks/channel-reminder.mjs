// Claude Code PostToolUse hook (wired in .claude/settings.json). After Claude edits a
// file of the estimator, it reminds Claude that the estimator ships through two more
// channels than estimator.html: the Copilot Cowork skill zip and the Claude Code plugin.
// Both carry the same skill folder (cowork/skills/d365-cost-estimate), so a change to
// the app can leave either one stale. See CLAUDE.md -> "Distribution channels".
//
// Each reminder is given once per session per kind, so a run of edits to the same area
// does not repeat it. Never blocks: any failure exits 0 silently.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

const REMINDERS = [
  {
    kind: 'contract',
    match: (p) =>
      p === 'src/model/schemas.ts' ||
      p === 'src/model/estimate.ts' ||
      p === 'src/model/persistence.ts' ||
      p.startsWith('src/catalog/'),
    text:
      'You changed the estimate contract or a catalog. The skill shipped through BOTH the ' +
      'Copilot Cowork zip and the Claude Code plugin mirrors these. Before finishing: ' +
      '(1) run `npm run gen:cowork`; (2) update the hand-written prose in ' +
      'cowork/skills/d365-cost-estimate/references/ per the sync table in cowork/README.md; ' +
      '(3) if the skill folder changed, bump the version in .claude-plugin/plugin.json and ' +
      'metadata.version in the skill\'s SKILL.md (the plugin test checks they match); ' +
      '(4) tell the user to rebuild the Cowork zip (cowork/build-skill-zip.ps1) and re-upload it.',
  },
  {
    kind: 'skill',
    match: (p) => p.startsWith('cowork/skills/'),
    text:
      'You changed the shared skill. It ships as the Copilot Cowork zip AND the Claude Code ' +
      'plugin. Bump the version in .claude-plugin/plugin.json and metadata.version in SKILL.md ' +
      '(plugin users only receive the change on a version bump), keep it vendor-neutral, keep ' +
      'every <!-- overlay:... --> anchor, and remind the user to rebuild and re-upload the Cowork zip.',
  },
  {
    kind: 'app',
    match: (p) => p.startsWith('src/'),
    text:
      'You changed the estimator app. After `npm run build`, the new estimator.html reaches ' +
      'Claude Code plugin users with the next plugin version bump (.claude-plugin/plugin.json), ' +
      'and Cowork users only after the zip is rebuilt (cowork/build-skill-zip.ps1) and re-uploaded. ' +
      'If the change affects what a seller is asked or how an answer maps to the JSON, update ' +
      'cowork/skills/d365-cost-estimate/ too. Mention both channels to the user when you finish.',
  },
];

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

try {
  const input = JSON.parse((await readStdin()) || '{}');
  const filePath = input?.tool_input?.file_path;
  const projectDir = process.env.CLAUDE_PROJECT_DIR || input?.cwd;
  if (!filePath || !projectDir) process.exit(0);

  const rel = relative(projectDir, filePath).split(sep).join('/');
  if (rel.startsWith('..')) process.exit(0);

  const hit = REMINDERS.find((r) => r.match(rel));
  if (!hit) process.exit(0);

  // Once per session per kind.
  const session = String(input.session_id || 'nosession').replace(/[^\w-]/g, '');
  const markDir = join(tmpdir(), 'd365-estimator-channel-reminders');
  const mark = join(markDir, `${session}.${hit.kind}`);
  if (existsSync(mark)) process.exit(0);
  mkdirSync(markDir, { recursive: true });
  writeFileSync(mark, '');

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: hit.text },
    }),
  );
} catch (e) {
  if (process.env.CHANNEL_REMINDER_DEBUG) console.error(e);
  // A reminder must never get in the way of an edit.
}
process.exit(0);
