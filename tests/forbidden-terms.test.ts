import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Organization-specific content lives only in gitignored overlays (cowork/overlays/<id>/).
// Each overlay may ship a forbidden-terms.txt naming words that must never appear in a
// tracked file. This gate runs only where such a file exists — the public repo has no
// list of names to leak. See cowork/README.md → "Customize for your organization".
const root = join(__dirname, '..');
const overlaysDir = join(root, 'cowork', 'overlays');
const textExt = new Set(['.md', '.json', '.txt', '.html', '.ts', '.tsx', '.js', '.mjs', '.css', '.yml', '.yaml', '.ps1']);

function loadTerms(): string[] {
  if (!existsSync(overlaysDir)) return [];
  const terms = new Set<string>();
  for (const id of readdirSync(overlaysDir)) {
    const file = join(overlaysDir, id, 'forbidden-terms.txt');
    if (!existsSync(file)) continue;
    for (const raw of readFileSync(file, 'utf-8').split(/\r?\n/)) {
      const t = raw.trim();
      if (t && !t.startsWith('#')) terms.add(t);
    }
  }
  return [...terms];
}

const terms = loadTerms();

describe.skipIf(terms.length === 0)('forbidden terms (local overlays present)', () => {
  it('appear in no tracked text file', () => {
    const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const rx = new RegExp(`\\b(?:${escaped.join('|')})\\b`, 'i');
    const tracked = execSync('git ls-files -z', { cwd: root })
      .toString('utf-8')
      .split('\0')
      .filter(Boolean);

    const hits: string[] = [];
    for (const rel of tracked) {
      const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase();
      if (!textExt.has(ext)) continue;
      const abs = join(root, rel);
      if (!existsSync(abs) || !statSync(abs).isFile()) continue;
      const lines = readFileSync(abs, 'utf-8').split(/\r?\n/);
      lines.forEach((line, i) => {
        const m = rx.exec(line);
        if (m) hits.push(`${rel}:${i + 1}: "${m[0]}"`);
      });
    }
    expect(hits, `forbidden terms in tracked files:\n${hits.join('\n')}`).toEqual([]);
  });
});
