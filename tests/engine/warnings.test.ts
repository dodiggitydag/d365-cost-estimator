import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { defaultConfig, effectiveConfig } from '../../src/model/config';
import { addRollout, newEstimate } from '../../src/model/estimate';
import { parseEstimateJson } from '../../src/model/persistence';
import { computeEstimate, inputWarnings } from '../../src/engine';
import type { Estimate, InputWarning } from '../../src/engine/types';

// Each case below is an input the schema accepts and the engine prices at $0 (or
// treats as one row) without raising anything. The warning is the only signal, so
// every test first proves the silent symptom, then that it is reported.

const config = defaultConfig();

function fresh(): Estimate {
  return newEstimate(config);
}

function ofKind(est: Estimate, kind: InputWarning['kind']): InputWarning[] {
  return inputWarnings(est, config).filter((w) => w.kind === kind);
}

describe('input warnings', () => {
  it('a healthy default estimate produces none', () => {
    expect(inputWarnings(fresh(), config)).toEqual([]);
    // Nor does a second wave from the Add rollout button.
    expect(inputWarnings(addRollout(fresh()), config)).toEqual([]);
  });

  it('zero-amount placeholders stay quiet whatever their window', () => {
    // A fresh estimate seeds $0 rows and a zero-credit agent on purpose; shortening
    // the horizon below their start month must not turn them into warnings.
    const est = fresh();
    est.horizonMonths = 6;
    est.customItems.push({
      id: 'off', name: 'Switched off', category: 'custom', monthlyAmount: 0, fromMonth: 30, toMonth: 2,
    });
    est.commerceScaleUnits = [{ id: 'csu-0', tier: 'no-such-tier', count: 0, fromMonth: 9, toMonth: 3 }];
    expect(est.copilotAgents[0].fromMonth).toBeGreaterThan(est.horizonMonths);
    expect(inputWarnings(est, config)).toEqual([]);
  });

  it('computeEstimate carries them separately from the schedule warnings', () => {
    const est = fresh();
    est.licenseSteps = [{ fromMonth: 1, counts: { erpFul: 500 } }];
    const result = computeEstimate(est, config);
    expect(result.inputWarnings.map((w) => w.kind)).toEqual(['unknown-license']);
    // `warnings` stays schedule-only: the rollout rows filter it by rolloutId and
    // the Environment plan shows it under "Check the schedule".
    expect(result.warnings).toEqual([]);
  });

  describe('license ids', () => {
    it('a mistyped license id is free and unentitled — and reported', () => {
      const est = fresh();
      est.licenseSteps = [{ fromMonth: 1, counts: { erpFul: 500 } }];
      const result = computeEstimate(est, config);
      expect(result.lines.filter((l) => l.id.startsWith('cals.'))).toEqual([]);

      const [w] = ofKind(est, 'unknown-license');
      expect(w.section).toBe('licenses');
      expect(w.rowId).toBe('erpFul');
      expect(w.message).toContain('“erpFul”');
      expect(w.message).toContain('500 from month 1');
      // Says what to do, and what the valid ids are.
      expect(w.message).toContain('Correct the id');
      expect(w.message).toContain('erpFull');
    });

    it('reports one warning per id, listing every step that uses it', () => {
      const est = fresh();
      est.licenseSteps = [
        { fromMonth: 1, counts: { erpFull: 100, erpFul: 50 } },
        { fromMonth: 13, counts: { erpFull: 100, erpFul: 75, Activity: 20 } },
      ];
      const found = ofKind(est, 'unknown-license');
      expect(found.map((w) => w.rowId)).toEqual(['erpFul', 'Activity']);
      expect(found[0].message).toContain('50 from month 1, 75 from month 13');
    });

    it('an unknown id at zero users, and every catalog id, stay quiet', () => {
      const est = fresh();
      est.licenseSteps = [
        {
          fromMonth: 1,
          counts: { ...Object.fromEntries(config.licenses.types.map((t) => [t.id, 5])), retired: 0 },
        },
      ];
      expect(ofKind(est, 'unknown-license')).toEqual([]);
    });

    it('follows the effective catalog, not a hard-coded list', () => {
      const est = fresh();
      est.licenseSteps = [{ fromMonth: 1, counts: { houseLicense: 10 } }];
      const custom = {
        ...config,
        licenses: {
          ...config.licenses,
          types: [...config.licenses.types, { id: 'houseLicense', label: 'House', accrualGB: {} }],
        },
      };
      expect(inputWarnings(est, config).map((w) => w.kind)).toEqual(['unknown-license']);
      expect(inputWarnings(est, custom)).toEqual([]);
    });
  });

  describe('steps past the horizon', () => {
    it('a license step that starts past the horizon never takes effect', () => {
      const est = fresh();
      est.licenseSteps.push({ fromMonth: 40, counts: { erpFull: 900 } });
      const result = computeEstimate(est, config);
      const users = result.lines.filter((l) => l.id.startsWith('cals.erpFull.'));
      expect(new Set(users.map((l) => l.trace.inputs.users))).toEqual(new Set([100]));

      const found = ofKind(est, 'past-horizon');
      expect(found).toHaveLength(1);
      expect(found[0].section).toBe('licenses');
      expect(found[0].message).toContain('license step from month 40');
      expect(found[0].message).toContain('36-month horizon');
      expect(found[0].message).toContain('extend the horizon');
    });

    it('a commerce step that starts past the horizon never takes effect', () => {
      const est = fresh();
      est.commerceSteps = [{ fromMonth: 37, transactionsPerMonth: 3000, averageOrderValue: 60 }];
      expect(computeEstimate(est, config).commerce).toEqual([]);

      const found = ofKind(est, 'past-horizon');
      expect(found).toHaveLength(1);
      expect(found[0].section).toBe('commerce');
      expect(found[0].message).toContain('Commerce volume step from month 37 (3,000 transactions/mo)');
    });

    it('a step in the last month of the horizon is fine', () => {
      const est = fresh();
      est.licenseSteps.push({ fromMonth: 36, counts: { erpFull: 900 } });
      est.commerceSteps = [{ fromMonth: 36, transactionsPerMonth: 3000, averageOrderValue: 60 }];
      expect(inputWarnings(est, config)).toEqual([]);
    });
  });

  describe('windows that can never be active', () => {
    it('custom cost item: inverted window', () => {
      const est = fresh();
      est.customItems = [
        { id: 'isv-1', name: 'Tax engine', category: 'isv', monthlyAmount: 900, fromMonth: 20, toMonth: 10 },
      ];
      expect(computeEstimate(est, config).lines.filter((l) => l.id.startsWith('custom.'))).toEqual([]);

      const [w] = ofKind(est, 'inverted-window');
      expect(w.section).toBe('items');
      expect(w.rowId).toBe('isv-1');
      expect(w.message).toContain('Cost item “Tax engine” runs month 20 → 10');
      expect(w.message).toContain('ends before it starts and costs nothing');
      expect(w.message).toContain('Set its To month');
    });

    it('custom cost item: window entirely past the horizon', () => {
      const est = fresh();
      est.customItems = [
        { id: 'isv-1', name: 'Tax engine', category: 'isv', monthlyAmount: 900, fromMonth: 37, toMonth: 48 },
      ];
      expect(computeEstimate(est, config).lines.filter((l) => l.id.startsWith('custom.'))).toEqual([]);

      const [w] = ofKind(est, 'past-horizon');
      expect(w.rowId).toBe('isv-1');
      expect(w.message).toContain('Cost item “Tax engine” starts at month 37, past the 36-month horizon');
      // A window that merely runs off the end is normal ("to month 99999" = forever).
      est.customItems[0].fromMonth = 36;
      expect(inputWarnings(est, config)).toEqual([]);
    });

    it('Copilot agent: inverted and past-horizon windows', () => {
      const est = fresh();
      est.copilotAgents = [
        { id: 'a1', name: 'Returns triage', creditsPerMonth: 60000, fromMonth: 12, toMonth: 6 },
        { id: 'a2', name: 'Collections', creditsPerMonth: 30000, fromMonth: 50, toMonth: 60 },
      ];
      expect(computeEstimate(est, config).copilot).toEqual([]);

      const found = inputWarnings(est, config);
      expect(found.map((w) => [w.kind, w.section, w.rowId])).toEqual([
        ['inverted-window', 'copilot', 'a1'],
        ['past-horizon', 'copilot', 'a2'],
      ]);
      expect(found[0].message).toContain('Copilot agent “Returns triage” (60,000 credits/mo) runs month 12 → 6');
      expect(found[1].message).toContain('starts at month 50');
    });

    it('Commerce Scale Unit row: inverted and past-horizon windows', () => {
      const est = fresh();
      est.commerceScaleUnits = [
        { id: 'csu-emea', tier: 'standard', count: 2, fromMonth: 30, toMonth: 12 },
        { id: 'csu-apac', tier: 'basic', count: 1, fromMonth: 37, toMonth: 60 },
      ];
      expect(computeEstimate(est, config).lines.filter((l) => l.id.startsWith('commerce.'))).toEqual([]);

      const found = inputWarnings(est, config);
      expect(found.map((w) => [w.kind, w.section, w.rowId])).toEqual([
        ['inverted-window', 'commerce', 'csu-emea'],
        ['past-horizon', 'commerce', 'csu-apac'],
      ]);
      expect(found[0].message).toContain('Commerce Scale Unit row “csu-emea” (2 × standard) runs month 30 → 12');
    });

    it('an inverted window that also starts past the horizon is reported once', () => {
      const est = fresh();
      est.customItems = [
        { id: 'x', name: 'X', category: 'custom', monthlyAmount: 5, fromMonth: 50, toMonth: 40 },
      ];
      expect(inputWarnings(est, config).map((w) => w.kind)).toEqual(['inverted-window']);
    });
  });

  it('a Scale Unit row with a tier the catalog does not have costs nothing — and is reported', () => {
    const est = fresh();
    est.commerceScaleUnits = [
      { id: 'csu-emea', tier: 'standrd', count: 2, fromMonth: 1, toMonth: 36 },
      { id: 'csu-ok', tier: 'standard', count: 1, fromMonth: 1, toMonth: 36 },
    ];
    const csuLines = computeEstimate(est, config).lines.filter((l) => l.id.startsWith('commerce.csu.'));
    expect(new Set(csuLines.map((l) => l.id.split('.')[2]))).toEqual(new Set(['csu-ok']));

    const found = ofKind(est, 'unknown-scale-unit-tier');
    expect(found).toHaveLength(1);
    expect(found[0].rowId).toBe('csu-emea');
    expect(found[0].message).toContain('Commerce Scale Unit row “csu-emea” (2 × standrd)');
    expect(found[0].message).toContain('the catalog has: basic, standard, premium');
    expect(found[0].message).toContain('Pick its tier again');
  });

  describe('duplicate ids', () => {
    it('rollouts', () => {
      const est = fresh();
      est.rollouts = [
        est.rollouts[0],
        { id: 'rollout-3', name: 'Wave 2', phases: [] },
        { id: 'rollout-3', name: 'Wave 3', phases: [] },
      ];
      const found = ofKind(est, 'duplicate-id');
      expect(found).toHaveLength(1);
      expect(found[0].section).toBe('rollouts');
      expect(found[0].rowId).toBe('rollout-3');
      expect(found[0].message).toContain('Rollouts “Wave 2”, “Wave 3” share the id “rollout-3”');
      expect(found[0].message).toContain('editing or removing one changes them all');
      expect(found[0].message).toContain('Give each its own id');
    });

    it('phases, scoped to one rollout', () => {
      let est = fresh();
      est = addRollout(est);
      // The same phase id in two different rollouts is not a collision…
      est.rollouts[1].phases[0].id = est.rollouts[0].phases[0].id;
      expect(ofKind(est, 'duplicate-id')).toEqual([]);
      // …but twice inside one rollout is.
      est.rollouts[1].phases[1].id = est.rollouts[1].phases[0].id;
      const found = ofKind(est, 'duplicate-id');
      expect(found).toHaveLength(1);
      expect(found[0].message).toContain('Rollout 2: phases “Implement”, “Prepare” share the id “r1-initiate”');
    });

    it('environments: only one of the rows is scheduled', () => {
      const est = fresh();
      est.environments = [
        { id: 'PERF-x1', typeId: 'PERF', name: 'Perf A' },
        { id: 'PERF-x1', typeId: 'PERF', name: 'Perf B' },
      ];
      const result = computeEstimate(est, config);
      expect(result.schedule.instances.filter((i) => i.id === 'PERF-x1').map((i) => i.name)).toEqual(['Perf A']);

      const found = result.inputWarnings;
      expect(found.map((w) => [w.kind, w.section, w.rowId])).toEqual([
        ['duplicate-id', 'environments', 'PERF-x1'],
      ]);
      expect(found[0].message).toContain('Environments “Perf A”, “Perf B” share the id “PERF-x1”');
      expect(found[0].message).toContain('only one of them is used');
    });

    it('custom items, Copilot agents and Scale Unit rows', () => {
      const est = fresh();
      est.customItems = [
        { id: 'item-1', name: 'Tax engine', category: 'isv', monthlyAmount: 900, fromMonth: 1, toMonth: 36 },
        { id: 'item-1', name: 'EDI', category: 'isv', monthlyAmount: 400, fromMonth: 1, toMonth: 36 },
        { id: 'item-2', name: 'Unique', category: 'isv', monthlyAmount: 1, fromMonth: 1, toMonth: 36 },
      ];
      est.copilotAgents = [
        { id: 'agent-1', name: 'Triage', creditsPerMonth: 1000, fromMonth: 1, toMonth: 36 },
        { id: 'agent-1', name: '', creditsPerMonth: 2000, fromMonth: 1, toMonth: 36 },
      ];
      est.commerceScaleUnits = [
        { id: 'csu-1', tier: 'basic', count: 1, fromMonth: 1, toMonth: 36 },
        { id: 'csu-1', tier: 'premium', count: 2, fromMonth: 1, toMonth: 36 },
      ];
      const found = ofKind(est, 'duplicate-id');
      expect(found.map((w) => [w.section, w.rowId])).toEqual([
        ['copilot', 'agent-1'],
        ['commerce', 'csu-1'],
        ['items', 'item-1'],
      ]);
      // A row with no name is named by its id rather than left blank.
      expect(found[0].message).toContain('Copilot agents “Triage”, “agent-1” share the id “agent-1”');
      expect(found[1].message).toContain('“csu-1 (1 × basic)”, “csu-1 (2 × premium)”');
      expect(found[2].message).toContain('Cost items “Tax engine”, “EDI” share the id “item-1”');
    });
  });

  // The frozen fixtures and the Cowork references are real exports: none of them
  // should trip a warning, or every user opening an older file would see a false one.
  const root = join(__dirname, '..', '..');
  const exportDirs = [
    join(root, 'tests', 'compat', 'fixtures'),
    join(root, 'cowork', 'skills', 'd365-cost-estimate', 'references'),
  ];
  const exports = exportDirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => f.endsWith('.estimate.json'))
      .map((f) => [basename(f), join(dir, f)] as const),
  );
  it.each(exports)('%s raises no input warnings', (_name, file) => {
    const est = parseEstimateJson(readFileSync(file, 'utf-8'));
    // Checked on the catalog the file is pinned to, as the app opens it.
    expect(inputWarnings(est, effectiveConfig(null, est.meta.catalogVersion))).toEqual([]);
  });
});
