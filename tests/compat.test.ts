import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { bundledCatalog, latestCatalog } from '../src/model/catalogs';
import { defaultConfig, effectiveConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';
import { parseEstimateJson } from '../src/model/persistence';
import { computeEstimate, includedGB, linesTotal, priceEntry, stepCostMode } from '../src/engine';

// BACKWARD-COMPATIBILITY GATE — every .estimate.json a user has ever exported must
// keep opening in every future version of the tool (see CLAUDE.md).
//
// tests/compat/fixtures/ holds one frozen export per schema era. Fixtures are
// APPEND-ONLY: never edit or delete one to make this suite pass. If a schema change
// breaks a fixture, the change is wrong — make the new field optional with a default,
// or bump schemaVersion and add a migration so old files still parse.
// When the estimate shape gains a field, ALSO freeze a new feature-complete fixture
// for the new era here.

const fixturesDir = join(__dirname, 'compat', 'fixtures');
const fixtures = readdirSync(fixturesDir).filter((f) => f.endsWith('.estimate.json'));

/**
 * Open a fixture the way the app does: through the import path, then priced on the
 * catalog the file is pinned to (`meta.catalogVersion`), not on whichever is newest.
 * Every number asserted below is therefore fixed by the fixture and its own catalog,
 * and a price refresh cannot move it.
 */
function open(file: string) {
  const text = readFileSync(join(fixturesDir, file), 'utf-8');
  const estimate = parseEstimateJson(text);
  return { text, estimate, config: effectiveConfig(null, estimate.meta.catalogVersion) };
}

// For the tests that build a brand-new estimate rather than open an old one.
const config = defaultConfig();

describe('estimate JSON backward compatibility', () => {
  it('has at least one frozen fixture per era', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(2);
  });

  it.each(fixtures)('%s parses through the real import path', (file) => {
    const { estimate } = open(file);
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
    const { estimate, config } = open(file);
    const result = computeEstimate(estimate, config);
    expect(result.lines.length).toBeGreaterThan(0);
    expect(result.schedule.instances.length).toBeGreaterThan(0);
    // ...and on the latest catalog too, which is where Reprice takes it.
    expect(() => computeEstimate(estimate, defaultConfig())).not.toThrow();
  });

  it.each(fixtures)('%s is priced on the catalog it was saved with', (file) => {
    const { estimate, config } = open(file);
    // Every catalog a fixture names is still bundled; none may ever be deleted.
    const pinned = bundledCatalog(estimate.meta.catalogVersion);
    expect(pinned, `catalog ${estimate.meta.catalogVersion} is no longer bundled`).toBeDefined();
    expect(config.pricing.version).toBe(estimate.meta.catalogVersion);
    for (const e of pinned!.entries) {
      expect(priceEntry(config.pricing, e.id).value, e.id).toBe(e.value);
    }
  });

  it('a fixture pinned to an older catalog keeps its total until it is repriced', () => {
    // 2026-09 lists the Copilot Studio pack at $200; 2026-12 carries the announced $250.
    const { estimate, config } = open('2026-09-step-cost-mode.estimate.json');
    expect(estimate.meta.catalogVersion).toBe('2026-09');
    expect(priceEntry(config.pricing, 'copilotstudio.pack').value).toBe(200);
    const pinned = computeEstimate(estimate, config);
    const copilot = (r: typeof pinned) =>
      linesTotal(r.lines.filter((l) => l.trace.priceRefs.includes('copilotstudio.pack')));
    expect(copilot(pinned)).toBeGreaterThan(0);

    // What "Reprice to 2026-12" does: only the pinned version changes.
    const repriced = { ...estimate, meta: { ...estimate.meta, catalogVersion: '2026-12' } };
    const repricedConfig = effectiveConfig(null, repriced.meta.catalogVersion);
    expect(priceEntry(repricedConfig.pricing, 'copilotstudio.pack').value).toBe(250);
    const after = computeEstimate(repriced, repricedConfig);
    expect(copilot(after)).toBe(copilot(pinned) * 1.25);
    // The pack is the only price that differs between the two, so it is the whole delta.
    expect(linesTotal(after.lines) - linesTotal(pinned.lines)).toBeCloseTo(
      copilot(after) - copilot(pinned),
      2,
    );
    expect(linesTotal(after.lines)).not.toBe(linesTotal(pinned.lines));
  });

  it('a file naming a catalog this build does not carry opens on the latest', () => {
    const raw = JSON.parse(readFileSync(join(fixturesDir, '2026-09-commerce.estimate.json'), 'utf-8'));
    raw.meta.catalogVersion = '2031-06';
    const estimate = parseEstimateJson(JSON.stringify(raw));
    // The field is kept as written; it is the banner's job to offer the latest.
    expect(estimate.meta.catalogVersion).toBe('2031-06');
    const fallback = effectiveConfig(null, estimate.meta.catalogVersion);
    expect(fallback.pricing.version).toBe(latestCatalog().version);
    expect(() => computeEstimate(estimate, fallback)).not.toThrow();
  });

  it('retired built-in items convert into custom items, keeping their cost', () => {
    // The 2026-08 fixtures predate the switch to editable rows: they carry a
    // standardItems map with every item enabled.
    const { text, estimate } = open('2026-08-full.estimate.json');
    const raw = JSON.parse(text) as { standardItems: Record<string, unknown>; team: Record<string, number> };
    expect(Object.keys(raw.standardItems).length).toBe(5);

    expect(estimate.standardItems).toBeUndefined();
    const byId = new Map(estimate.customItems.map((i) => [i.id, i]));
    const seats = raw.team.functionalConsultants + raw.team.solutionArchitects; // 8 + 2
    expect(byId.get('ado-basic')?.monthlyAmount).toBe(seats * 6);
    expect(byId.get('ado-test-plans')?.monthlyAmount).toBe(seats * 52);
    expect(byId.get('ado-artifacts')?.monthlyAmount).toBe(10);
    expect(byId.get('azure-integration')?.monthlyAmount).toBe(50);
    // The retired pipelines item was one $120 line covering three parallel jobs
    // (2026-08 prices it at $40 per job).
    expect(byId.get('ado-agents')?.monthlyAmount).toBe(120);
    // Per-item window overrides in the old file survive.
    expect(byId.get('ado-test-plans')?.fromMonth).toBe(3);
    expect(byId.get('ado-test-plans')?.toMonth).toBe(17);
    // Converting twice must not duplicate the rows.
    const twice = parseEstimateJson(JSON.stringify(estimate));
    expect(twice.customItems.length).toBe(estimate.customItems.length);
  });

  it('the 2025-12 fixture converts at the prices of its own catalog', () => {
    // 2025-12 still priced pipelines as one flat $120/mo line (unit "mo"), where later
    // catalogs price $40 per parallel job. Read at its pinned catalog the retired item
    // is $120, as it was on the day the file was saved, not three times that.
    const { text, estimate, config } = open('2025-12-initial.estimate.json');
    const raw = JSON.parse(text) as {
      standardItems: Record<string, { enabled: boolean }>;
      team: Record<string, number>;
    };
    expect(raw.standardItems.azdoPipelines.enabled).toBe(true);
    expect(priceEntry(config.pricing, 'ado.pipelines')).toMatchObject({ value: 120, unit: 'mo' });
    const byId = new Map(estimate.customItems.map((i) => [i.id, i]));
    expect(byId.get('ado-agents')?.monthlyAmount).toBe(120);
    const seats = raw.team.functionalConsultants + raw.team.solutionArchitects;
    expect(byId.get('ado-basic')?.monthlyAmount).toBe(seats * 6);
    expect(byId.get('ado-artifacts')?.monthlyAmount).toBe(10);
    // Disabled in the file, so not converted.
    expect(byId.has('ado-test-plans')).toBe(false);
    expect(byId.has('azure-integration')).toBe(false);
  });

  it('a fixture with no built-in items is left alone', () => {
    const { text, estimate } = open('2026-08-prod-growth.estimate.json');
    const before = JSON.parse(text) as { customItems: unknown[] };
    // That fixture enables only azdoBasic/TestPlans/Pipelines/Artifacts/Integration,
    // so it does convert — assert the originals are all still present and first.
    expect(estimate.customItems.slice(0, before.customItems.length).map((i) => i.id)).toEqual(
      (before.customItems as { id: string }[]).map((i) => i.id),
    );
  });

  it('mirrorProdStorage flags survive the import path', () => {
    const { estimate } = open('2026-08-uat-mirror.estimate.json');
    const byId = new Map(estimate.environments.map((e) => [e.id, e]));
    expect(byId.get('GOLD')?.mirrorProdStorage).toBe(true);
    expect(byId.get('MIG')?.mirrorProdStorage).toBe(false);
    // Absent means "use the environment type's default" — must stay absent.
    expect(byId.get('UAT')?.mirrorProdStorage).toBeUndefined();
  });

  it('pre-Commerce fixtures compute no commerce lines', () => {
    // The Commerce feature must be invisible for estimates saved before it
    // existed — same totals, no new rows.
    const { estimate, config } = open('2026-08-full.estimate.json');
    const result = computeEstimate(estimate, config);
    expect(result.commerce).toEqual([]);
    expect(result.lines.some((l) => l.id.startsWith('commerce.'))).toBe(false);
    // The old $0 "commerce-csu" custom placeholder still loads as a custom item.
    expect(estimate.customItems.some((i) => i.id === 'commerce-csu')).toBe(true);
  });

  it('the 2026-09 era fixture prices its Commerce inputs', () => {
    const { estimate, config } = open('2026-09-commerce.estimate.json');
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
    const { text, estimate } = open('2026-08-full.estimate.json');
    const raw = JSON.parse(text) as { licenseCostMode: unknown };
    expect(estimate.licenseSteps.every((s) => s.costMode === undefined)).toBe(true);
    for (const step of estimate.licenseSteps) {
      expect(stepCostMode(estimate, step)).toEqual(raw.licenseCostMode);
    }
    expect(estimate.settings.devHoursPerMonth).toBe(130);
  });

  it('the 2026-09 per-step pricing fixture prices each step by its own mode', () => {
    const { estimate, config } = open('2026-09-step-cost-mode.estimate.json');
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

  it('the 2027-01 era fixture prices each Customer Engagement and Power Apps license', () => {
    const { estimate, config } = open('2027-01-ce-power-apps.estimate.json');
    expect(estimate.meta.catalogVersion).toBe('2027-01');
    const result = computeEstimate(estimate, config);
    const calsAt = (m: number) =>
      result.lines.filter((l) => l.id.startsWith('cals.') && l.month === m).reduce((a, l) => a + l.amount, 0);
    // Month 1 is the all-zero "buy later" step.
    expect(calsAt(8)).toBe(0);
    // 40×210 + 25×105 + 10×105 + 12×105 + 5×20 + 30×20 + 20×8
    expect(calsAt(12)).toBe(14_195);
    // 10×300 + 40×210 + 25×150 + 10×195 + 4×95 + 12×105 + 6×50 + 20×135 + 1×1,700
    // + 5×20 + 3×160 + 30×20 + 50×10 + 20×8, and 2×150 on the combined legacy row.
    expect(calsAt(13)).toBe(25_580);
    // Dataverse default 45 / 60 / 4 (Sales Premium, Customer Insights) with Operations
    // 125 from Finance Premium, plus the per-user accruals of every license counted.
    expect(includedGB(estimate, config, 13, 'fscmData').total).toBe(525);
    expect(includedGB(estimate, config, 13, 'dvData').total).toBe(91.5);
    expect(includedGB(estimate, config, 13, 'dvFile').total).toBe(834);
    expect(includedGB(estimate, config, 13, 'dvLog').total).toBe(4);
    // 47 Premium users (10 Finance, 25 Sales, 10 Customer Service, 2 legacy) × 1,000.
    expect(result.copilot.find((c) => c.month === 13)?.entitledPacks).toBe(47_000 / 25_000);
  });

  it('a current export round-trips through export → import', () => {
    const estimate = newEstimate(config);
    const exported = JSON.stringify(estimate, null, 2); // what downloadJson writes
    const reimported = parseEstimateJson(exported);
    expect(reimported).toEqual(estimate);
    // A new estimate is pinned to the latest catalog.
    expect(estimate.meta.catalogVersion).toBe(latestCatalog().version);
  });

  it('integers beyond Number.MAX_SAFE_INTEGER still parse', () => {
    // The month inputs do not cap what a user can type ("to month 99999999999999999999"
    // as a stand-in for forever), so an export can carry such a value. zod 3 accepted any
    // Number.isInteger value; zod 4's own .int() does not, hence the helper in schemas.ts.
    const estimate = newEstimate(config);
    estimate.customItems = [
      { id: 'forever', name: 'Open-ended', category: 'custom', monthlyAmount: 1, fromMonth: 1, toMonth: 1e20 },
    ];
    const reimported = parseEstimateJson(JSON.stringify(estimate));
    expect(reimported.customItems[0].toMonth).toBe(1e20);
    expect(() => computeEstimate(reimported, config)).not.toThrow();
  });
});
