import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeEstimate } from '../src/engine';
import { linesTotal } from '../src/engine/aggregate';
import { bundledCatalogs, catalogPin, latestCatalog, priceChanges } from '../src/model/catalogs';
import { effectiveConfig } from '../src/model/config';
import { parseEstimateJson } from '../src/model/persistence';
import { CATALOG_CHANGES_FILE, withCatalogVersion } from '../scripts/cowork-refs';

// "Reprice an existing estimate" in the skill (Cowork zip and Claude Code plugin alike).
// The skill cannot run the engine in Cowork, so it reprices by changing exactly one field,
// meta.catalogVersion, and tells the user what moved from references/catalog-changes.md.
// These tests prove that recipe, applied to every saved estimate on an older catalog,
// lands where the estimator's own Reprice button lands, and that what the skill tells the
// user is the list the estimator's banner shows.
const root = join(__dirname, '..');
const skillDir = join(root, 'cowork', 'skills', 'd365-cost-estimate');
const skillMd = readFileSync(join(skillDir, 'SKILL.md'), 'utf-8');
const changesMd = readFileSync(join(skillDir, 'references', CATALOG_CHANGES_FILE), 'utf-8');
const latest = latestCatalog().version;

const sources = [join(root, 'tests', 'compat', 'fixtures'), join(root, 'samples')];
const saved = sources.flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.estimate.json'))
    .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf-8') })),
);
const older = saved.filter((s) => catalogPin(parseEstimateJson(s.text).meta.catalogVersion).status === 'older');

const total = (est: ReturnType<typeof parseEstimateJson>, version: string) =>
  linesTotal(computeEstimate(est, effectiveConfig(null, version)).lines);

/** The markdown section of catalog-changes.md for one older catalog. */
function section(version: string): string {
  const head = `## From \`${version}\` to \`${latest}\``;
  const start = changesMd.indexOf(head);
  if (start < 0) return '';
  const next = changesMd.indexOf('\n## ', start + head.length);
  return changesMd.slice(start, next < 0 ? undefined : next);
}

describe('skill: reprice an existing estimate', () => {
  it('has saved estimates on older catalogs to exercise', () => {
    expect(older.length).toBeGreaterThan(0);
  });

  it.each(older.map((s) => [s.name, s] as const))('%s: the skill recipe matches Reprice', (_, s) => {
    const original = parseEstimateJson(s.text);
    const from = original.meta.catalogVersion;

    // The estimator tells the user: it opens on its own catalog with the newer one bundled.
    expect(catalogPin(from).status).toBe('older');

    // The skill's recipe: change meta.catalogVersion and nothing else.
    const repriced = parseEstimateJson(withCatalogVersion(s.text, latest, s.name));
    expect(catalogPin(repriced.meta.catalogVersion).status).toBe('latest');
    expect({ ...repriced, meta: { ...repriced.meta, catalogVersion: from } }).toEqual(original);

    // Same result as the Reprice button, which also changes only meta.catalogVersion.
    const viaButton = { ...original, meta: { ...original.meta, catalogVersion: latest } };
    expect(total(repriced, latest)).toBe(total(viaButton, latest));
  });

  it('repricing actually moves a total somewhere (the recipe is not a no-op)', () => {
    const moved = older.filter((s) => {
      const est = parseEstimateJson(s.text);
      const repriced = parseEstimateJson(withCatalogVersion(s.text, latest, s.name));
      return total(est, est.meta.catalogVersion) !== total(repriced, latest);
    });
    expect(moved.length).toBeGreaterThan(0);
  });

  it('catalog-changes.md lists, for every older catalog, exactly the banner\'s price changes', () => {
    expect(changesMd).toContain(`**Latest catalog:** \`${latest}\``);
    for (const cat of bundledCatalogs().filter((c) => c.version !== latest)) {
      const text = section(cat.version);
      expect(text, `catalog-changes.md has no section for ${cat.version}`).not.toBe('');
      const listed = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
      expect(listed).toEqual(priceChanges(cat, latestCatalog()).map((c) => c.id));
    }
  });

  it('SKILL.md carries the reprice workflow and its guarantees', () => {
    expect(skillMd).toContain('## Reprice an existing estimate');
    expect(skillMd).toContain('references/catalog-changes.md');
    expect(skillMd).toMatch(/Change exactly one field/);
    expect(skillMd).toMatch(/Do not invent the new total/);
    // The trigger phrases live in the description, which decides whether the skill loads.
    const front = skillMd.split(/^---$/m)[1] ?? '';
    expect(front).toMatch(/reprice/i);
  });
});

// The LLM eval (evals/reprice-old-estimate, run with `claude plugin eval`) hard-codes the
// latest catalog in its graders. A price refresh that adds a catalog must update them.
describe('skill reprice eval case', () => {
  const evalDir = join(root, 'evals', 'reprice-old-estimate');
  it('graders expect the latest catalog and the prompt still holds an older one', () => {
    const graders = readdirSync(join(evalDir, 'graders'))
      .map((f) => readFileSync(join(evalDir, 'graders', f), 'utf-8'))
      .join('\n');
    expect(graders, `update evals/reprice-old-estimate/graders to catalog ${latest}`).toContain(latest);
    const prompt = readFileSync(join(evalDir, 'prompt.md'), 'utf-8');
    const json = prompt.slice(prompt.indexOf('```json') + 7, prompt.lastIndexOf('```'));
    const est = parseEstimateJson(json);
    expect(catalogPin(est.meta.catalogVersion).status).toBe('older');
    // The llm grader quotes this version's pack price change.
    expect(section(est.meta.catalogVersion)).toContain('copilotstudio.pack');
  });
});
