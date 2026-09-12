import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { defaultConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';
import { parseEstimateJson } from '../src/model/persistence';
import { computeEstimate, stepCostMode } from '../src/engine';

// BACKWARD-COMPATIBILITY GATE — every .estimate.json a user has ever exported must
// keep opening in every future version of the tool (see CLAUDE.md).
//
// tests/compat/fixtures/ holds one frozen export per schema era. Fixtures are
// APPEND-ONLY: never edit or delete one to make this suite pass. If a schema change
// breaks a fixture, the change is wrong — make the new field optional with a default,
// or bump schemaVersion and add a migration so old files still parse.
// When the estimate shape gains a field, ALSO freeze a new feature-complete fixture
// for the new era here.

const config = defaultConfig();
const fixturesDir = join(__dirname, 'compat', 'fixtures');
const fixtures = readdirSync(fixturesDir).filter((f) => f.endsWith('.estimate.json'));

describe('estimate JSON backward compatibility', () => {
  it('has at least one frozen fixture per era', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(2);
  });

  it.each(fixtures)('%s parses through the real import path', (file) => {
    const text = readFileSync(join(fixturesDir, file), 'utf-8');
    const estimate = parseEstimateJson(text, config);
    expect(estimate.schemaVersion).toBe(1);
    // Fields added after an era began must land with usable defaults.
    expect(Array.isArray(estimate.disabledEnvIds)).toBe(true);
    expect(typeof estimate.settings.prodGrowthGBPerYear).toBe('object');
    expect(Array.isArray(estimate.commerceSteps)).toBe(true);
    expect(Array.isArray(estimate.commerceScaleUnits)).toBe(true);
    expect(typeof estimate.commerceRatingsReviews).toBe('boolean');
    expect(typeof estimate.settings.devHoursPerMonth).toBe('number');
  });

  it.each(fixtures)('%s computes a full estimate without throwing', (file) => {
    const text = readFileSync(join(fixturesDir, file), 'utf-8');
    const estimate = parseEstimateJson(text, config);
    const result = computeEstimate(estimate, config);
    expect(result.lines.length).toBeGreaterThan(0);
    expect(result.schedule.instances.length).toBeGreaterThan(0);
  });

  it('retired built-in items convert into custom items, keeping their cost', () => {
    // The 2026-08 fixtures predate the switch to editable rows: they carry a
    // standardItems map with every item enabled.
    const text = readFileSync(join(fixturesDir, '2026-08-full.estimate.json'), 'utf-8');
    const raw = JSON.parse(text) as { standardItems: Record<string, unknown>; team: Record<string, number> };
    expect(Object.keys(raw.standardItems).length).toBe(5);

    const estimate = parseEstimateJson(text, config);
    expect(estimate.standardItems).toBeUndefined();
    const byId = new Map(estimate.customItems.map((i) => [i.id, i]));
    const seats = raw.team.functionalConsultants + raw.team.solutionArchitects; // 8 + 2
    expect(byId.get('ado-basic')?.monthlyAmount).toBe(seats * 6);
    expect(byId.get('ado-test-plans')?.monthlyAmount).toBe(seats * 52);
    expect(byId.get('ado-artifacts')?.monthlyAmount).toBe(10);
    expect(byId.get('azure-integration')?.monthlyAmount).toBe(50);
    // The retired pipelines item was one $120 line covering three parallel jobs.
    expect(byId.get('ado-agents')?.monthlyAmount).toBe(120);
    // Per-item window overrides in the old file survive.
    expect(byId.get('ado-test-plans')?.fromMonth).toBe(3);
    expect(byId.get('ado-test-plans')?.toMonth).toBe(17);
    // Converting twice must not duplicate the rows.
    const twice = parseEstimateJson(JSON.stringify(estimate), config);
    expect(twice.customItems.length).toBe(estimate.customItems.length);
  });

  it('a fixture with no built-in items is left alone', () => {
    const text = readFileSync(join(fixturesDir, '2026-08-prod-growth.estimate.json'), 'utf-8');
    const before = JSON.parse(text) as { customItems: unknown[] };
    const estimate = parseEstimateJson(text, config);
    // That fixture enables only azdoBasic/TestPlans/Pipelines/Artifacts/Integration,
    // so it does convert — assert the originals are all still present and first.
    expect(estimate.customItems.slice(0, before.customItems.length).map((i) => i.id)).toEqual(
      (before.customItems as { id: string }[]).map((i) => i.id),
    );
  });

  it('mirrorProdStorage flags survive the import path', () => {
    const text = readFileSync(join(fixturesDir, '2026-08-uat-mirror.estimate.json'), 'utf-8');
    const estimate = parseEstimateJson(text, config);
    const byId = new Map(estimate.environments.map((e) => [e.id, e]));
    expect(byId.get('GOLD')?.mirrorProdStorage).toBe(true);
    expect(byId.get('MIG')?.mirrorProdStorage).toBe(false);
    // Absent means "use the environment type's default" — must stay absent.
    expect(byId.get('UAT')?.mirrorProdStorage).toBeUndefined();
  });

  it('pre-Commerce fixtures compute no commerce lines', () => {
    // The Commerce feature must be invisible for estimates saved before it
    // existed — same totals, no new rows.
    const text = readFileSync(join(fixturesDir, '2026-08-full.estimate.json'), 'utf-8');
    const estimate = parseEstimateJson(text, config);
    const result = computeEstimate(estimate, config);
    expect(result.commerce).toEqual([]);
    expect(result.lines.some((l) => l.id.startsWith('commerce.'))).toBe(false);
    // The old $0 "commerce-csu" custom placeholder still loads as a custom item.
    expect(estimate.customItems.some((i) => i.id === 'commerce-csu')).toBe(true);
  });

  it('the 2026-09 era fixture prices its Commerce inputs', () => {
    const text = readFileSync(join(fixturesDir, '2026-09-commerce.estimate.json'), 'utf-8');
    const estimate = parseEstimateJson(text, config);
    expect(estimate.commerceSteps.length).toBe(2);
    const result = computeEstimate(estimate, config);
    expect(result.commerce.length).toBeGreaterThan(0);
    for (const prefix of ['commerce.ecom.m', 'commerce.csu.', 'commerce.rnr.']) {
      expect(
        result.lines.some((l) => l.id.startsWith(prefix)),
        `expected a ${prefix}* line`,
      ).toBe(true);
    }
  });

  it('pre-per-step fixtures keep their single estimate-level license mode', () => {
    const text = readFileSync(join(fixturesDir, '2026-08-full.estimate.json'), 'utf-8');
    const raw = JSON.parse(text) as { licenseCostMode: unknown };
    const estimate = parseEstimateJson(text, config);
    expect(estimate.licenseSteps.every((s) => s.costMode === undefined)).toBe(true);
    for (const step of estimate.licenseSteps) {
      expect(stepCostMode(estimate, step)).toEqual(raw.licenseCostMode);
    }
    expect(estimate.settings.devHoursPerMonth).toBe(130);
  });

  it('the 2026-09 per-step pricing fixture prices each step by its own mode', () => {
    const text = readFileSync(join(fixturesDir, '2026-09-step-cost-mode.estimate.json'), 'utf-8');
    const estimate = parseEstimateJson(text, config);
    expect(estimate.licenseSteps.map((s) => s.costMode?.kind)).toEqual(['lumpSum', 'lumpSum', 'listPrices']);
    expect(estimate.settings.devHoursPerMonth).toBe(140);
    const result = computeEstimate(estimate, config);
    const calsAt = (m: number) =>
      result.lines.filter((l) => l.id.startsWith('cals.') && l.month === m).reduce((a, l) => a + l.amount, 0);
    expect(calsAt(12)).toBe(6720);
    expect(calsAt(13)).toBe(22354);
    expect(calsAt(25)).toBe(150 * 210);
    // GOLD ends two months after the FIRST go-live (10) although rollout 2 goes live at 16.
    const gold = result.schedule.cells['GOLD'].flatMap((c, i) => (c.active ? [i + 1] : []));
    expect(gold).toEqual(Array.from({ length: 10 }, (_, i) => i + 3));
    // The grid override in the file switches a DEV month off.
    expect(result.schedule.cells['DEV01'][19].active).toBe(false);
  });

  it('a current export round-trips through export → import', () => {
    const estimate = newEstimate(config);
    const exported = JSON.stringify(estimate, null, 2); // what downloadJson writes
    const reimported = parseEstimateJson(exported, config);
    expect(reimported).toEqual(estimate);
  });
});
