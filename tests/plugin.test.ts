import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The Claude Code plugin (.claude-plugin/) ships the same skill folder as the Cowork zip.
// These checks keep the two manifests pointing at it and the versions in step.
// CLAUDE.md -> "Distribution channels".
const root = join(__dirname, '..');
const readJson = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf-8'));

const plugin = readJson('.claude-plugin/plugin.json');
const marketplace = readJson('.claude-plugin/marketplace.json');
const skillMd = readFileSync(
  join(root, 'cowork', 'skills', 'd365-cost-estimate', 'SKILL.md'),
  'utf-8',
);
const frontVersion = /^\s+version:\s*"?([^"\n]+)"?\s*$/m.exec(skillMd.split(/^---$/m)[1] ?? '')?.[1];

describe('Claude Code plugin', () => {
  it('the marketplace lists this plugin from the repository root', () => {
    const entry = marketplace.plugins.find((p: { name: string }) => p.name === plugin.name);
    expect(entry, `marketplace.json has no entry named ${plugin.name}`).toBeDefined();
    expect(entry.source).toBe('./');
    // plugin.json is the one place the version lives; a second copy here would drift.
    expect(entry.version).toBeUndefined();
  });

  it('every skills path exists and holds the shared skill', () => {
    for (const p of plugin.skills as string[]) {
      expect(existsSync(join(root, p, 'd365-cost-estimate', 'SKILL.md'))).toBe(true);
    }
  });

  it('plugin version is semver and matches metadata.version in SKILL.md', () => {
    expect(plugin.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(frontVersion, 'SKILL.md frontmatter has no metadata.version').toBeDefined();
    expect(frontVersion).toBe(plugin.version);
  });

  it('the plugin ships estimator.html at its root, where SKILL.md says it is', () => {
    expect(existsSync(join(root, 'estimator.html'))).toBe(true);
    expect(skillMd).toContain('${CLAUDE_PLUGIN_ROOT}/estimator.html');
  });
});
