import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import commerceJson from '../src/catalog/commerce.json';
import environmentsJson from '../src/catalog/environments.json';
import licensesJson from '../src/catalog/licenses.json';
import { latestCatalog } from '../src/model/catalogs';
import { defaultConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';
import { parseEstimateJson } from '../src/model/persistence';
import { computeEstimate } from '../src/engine';
import {
  CONTRACT_FILE,
  ESTIMATE_FILES,
  IDS_END,
  IDS_START,
  SCHEMA_FILE,
  estimateJsonSchema,
  generateCoworkRefs,
  syncCoworkRefs,
  withCatalogVersion,
  withIdsBlock,
} from '../scripts/cowork-refs';

// The Cowork skill's reference JSONs are what the skill emits, so they must parse
// through the real import path (cowork/README.md sync table).
const config = defaultConfig();
const refDir = join(__dirname, '..', 'cowork', 'skills', 'd365-cost-estimate', 'references');
const files = ['template.estimate.json', 'example.estimate.json'];
const read = (file: string) => readFileSync(join(refDir, file), 'utf-8');

const licenseIds = new Set(licensesJson.types.map((t) => t.id));
const envTypeIds = new Set(environmentsJson.map((t) => t.id));
const scaleUnitTiers = new Set(commerceJson.scaleUnits.map((s) => s.id));

describe('cowork skill reference estimates', () => {
  it.each(files)('%s parses and computes', (file) => {
    const est = parseEstimateJson(read(file));
    const result = computeEstimate(est, config);
    expect(result.schedule.instances.length).toBeGreaterThan(0);
  });

  it('template mirrors newEstimate() on the fields the skill sets', () => {
    const tpl = parseEstimateJson(read('template.estimate.json'));
    const fresh = newEstimate(config);
    expect(tpl.team).toEqual(fresh.team);
    expect(tpl.settings).toEqual(fresh.settings);
    expect(tpl.horizonMonths).toBe(fresh.horizonMonths);
    expect(tpl.copilotAgents.map((a) => a.id)).toEqual(fresh.copilotAgents.map((a) => a.id));
    expect(tpl.customItems).toEqual(fresh.customItems);
    expect(tpl.commerceSteps).toEqual(fresh.commerceSteps);
    expect(tpl.commerceScaleUnits).toEqual(fresh.commerceScaleUnits);
    expect(tpl.commerceRatingsReviews).toBe(fresh.commerceRatingsReviews);
  });

  // The schema takes any string for these three, and the engine prices an unknown one
  // at $0. A reference file that teaches the skill a wrong id is worse than no example.
  it.each(files)('%s uses only ids the catalogs define', (file) => {
    const est = parseEstimateJson(read(file));
    for (const step of est.licenseSteps) {
      for (const id of Object.keys(step.counts)) {
        expect(licenseIds.has(id), `license id "${id}" (step from month ${step.fromMonth})`).toBe(true);
      }
    }
    for (const env of est.environments) {
      expect(envTypeIds.has(env.typeId), `environment type "${env.typeId}" (${env.id})`).toBe(true);
    }
    for (const row of est.commerceScaleUnits) {
      expect(scaleUnitTiers.has(row.tier), `Scale Unit tier "${row.tier}" (${row.id})`).toBe(true);
    }
  });
});

describe('cowork skill references generated from the source', () => {
  it('are up to date (otherwise: run npm run gen:cowork)', () => {
    const stale = syncCoworkRefs(refDir, false);
    expect(
      stale,
      `${stale.join(', ')} in cowork/skills/d365-cost-estimate/references is out of date: run npm run gen:cowork`,
    ).toEqual([]);
  });

  it('the generator leaves its own output alone', () => {
    const current = Object.fromEntries(
      [SCHEMA_FILE, CONTRACT_FILE, ...ESTIMATE_FILES].map((f) => [f, read(f).replace(/\r\n/g, '\n')]),
    );
    expect(generateCoworkRefs(generateCoworkRefs(current))).toEqual(generateCoworkRefs(current));
  });

  it('the id block lists every id of each catalog and the latest catalog version', () => {
    const md = read(CONTRACT_FILE);
    const block = md.slice(md.indexOf(IDS_START), md.indexOf(IDS_END));
    for (const id of [...licenseIds, ...envTypeIds, ...scaleUnitTiers]) {
      expect(block, id).toContain(`\`${id}\``);
    }
    expect(block).toContain(`\`${latestCatalog().version}\``);
  });

  it('a stale block is replaced, and nothing outside the markers is touched', () => {
    const stale = `intro\n${IDS_START}\nold list: \`retiredId\`\n${IDS_END}\noutro\n`;
    const next = withIdsBlock(stale);
    expect(next.startsWith(`intro\n${IDS_START}\n`)).toBe(true);
    expect(next.endsWith(`\n${IDS_END}\noutro\n`)).toBe(true);
    expect(next).not.toContain('retiredId');
    expect(withIdsBlock(next)).toBe(next);
  });

  it('a missing or repeated marker is an error, not a silent no-op', () => {
    expect(() => withIdsBlock('no markers here')).toThrow(/must contain/);
    expect(() => withIdsBlock(`${IDS_END}\n${IDS_START}\n`)).toThrow(/must contain/);
    expect(() => withIdsBlock(`${IDS_START}\n${IDS_END}\n${IDS_START}\n${IDS_END}\n`)).toThrow(/must contain/);
  });

  it('the catalog pin is rewritten in place, keeping the hand layout', () => {
    const json = '{\n  "meta": { "name": "x", "catalogVersion": "2001-01" },\n  "horizonMonths": 36\n}\n';
    expect(withCatalogVersion(json, '2031-06')).toBe(json.replace('2001-01', '2031-06'));
    expect(() => withCatalogVersion('{}', '2031-06')).toThrow(/exactly once/);
  });

  it('the JSON Schema is the input shape: defaulted keys optional, whole-number fields integer', () => {
    const schema = estimateJsonSchema() as {
      required: string[];
      properties: Record<string, { type?: string; properties?: Record<string, { type?: string }> }>;
    };
    expect(schema.required).toContain('licenseSteps');
    // Defaulted on import, so a file may leave them out.
    for (const key of ['commerceSteps', 'commerceScaleUnits', 'commerceRatingsReviews', 'disabledEnvIds']) {
      expect(schema.required, key).not.toContain(key);
      expect(schema.properties, key).toHaveProperty(key);
    }
    expect(schema.properties.horizonMonths.type).toBe('integer');
    expect(schema.properties.team.properties!.concurrentDevs.type).toBe('integer');
    // Fractions are valid here: packs owned, and every dollar or GB figure.
    expect(schema.properties.copilotPacksOwned.type).toBe('number');
  });
});

// question-mapping.md is prose and stays hand-written. Three places in it name license
// ids in a form that can be read back without guessing: the id table, `counts.<id>`
// references, and the keys of "counts": { ... } JSON examples. Other backticked words
// are not checked — telling a license id from any other identifier in prose would be
// guesswork, and a check that guesses is a flaky one.
describe('license ids named in the hand-written skill references', () => {
  const mapping = read('question-mapping.md');

  it('the id table in question-mapping.md is exactly the catalog', () => {
    const lines = mapping.split(/\r?\n/);
    const header = lines.findIndex((l) => /^\|\s*id\s*\|\s*Meaning\s*\|\s*$/.test(l));
    expect(header, 'question-mapping.md has lost its "| id | Meaning |" license table').toBeGreaterThanOrEqual(0);
    const listed: string[] = [];
    for (const line of lines.slice(header + 2)) {
      const cell = /^\|\s*`([^`]+)`\s*\|/.exec(line);
      if (!cell) break;
      listed.push(cell[1]);
    }
    expect(listed).toEqual([...licenseIds]);
  });

  it.each(['question-mapping.md', CONTRACT_FILE])('%s names no license id the catalog lacks', (file) => {
    const text = read(file);
    const named = new Set<string>();
    for (const m of text.matchAll(/\bcounts\.([A-Za-z][A-Za-z0-9]*)/g)) named.add(m[1]);
    for (const example of text.matchAll(/"counts"\s*:\s*\{([^}]*)\}/g)) {
      for (const key of example[1].matchAll(/"([^"]+)"\s*:/g)) named.add(key[1]);
    }
    expect(named.size, `${file} has no license id examples left to check`).toBeGreaterThan(0);
    expect([...named].filter((id) => !licenseIds.has(id))).toEqual([]);
  });
});

// Gitignored organization overlays (cowork/overlays/<id>/references/*.estimate.json) get
// the same treatment when present on this machine; the suite skips them otherwise.
const overlaysDir = join(__dirname, '..', 'cowork', 'overlays');
const overlayFiles: string[] = existsSync(overlaysDir)
  ? readdirSync(overlaysDir).flatMap((id) => {
      const dir = join(overlaysDir, id, 'references');
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((f) => f.endsWith('.estimate.json'))
        .map((f) => join(dir, f));
    })
  : [];

describe.skipIf(overlayFiles.length === 0)('overlay reference estimates (local only)', () => {
  it.each(overlayFiles)('%s parses and computes', (file) => {
    const est = parseEstimateJson(readFileSync(file, 'utf-8'));
    const result = computeEstimate(est, config);
    expect(result.schedule.instances.length).toBeGreaterThan(0);
  });
});
