import { describe, expect, it } from 'vitest';
import { defaultConfig, effectiveConfig } from '../../src/model/config';
import { newEstimate } from '../../src/model/estimate';
import { parseOverridesJson } from '../../src/model/persistence';
import { estimateSchema } from '../../src/model/schemas';
import { goLiveMonth } from '../../src/engine';
import type { StarterItem } from '../../src/engine/types';

function withStarters(starterItems: StarterItem[]) {
  return newEstimate(effectiveConfig({ starterItems }));
}

describe('starter items', () => {
  it('are empty by default, so a new estimate keeps only the built-in rows', () => {
    const config = defaultConfig();
    expect(config.starterItems).toEqual([]);
    expect(newEstimate(config).customItems.map((i) => i.id)).toEqual([
      'ado-basic',
      'ado-agents',
      'ado-artifacts',
      'ado-test-plans',
      'azure-integration',
      'example-fabric',
    ]);
  });

  it('are appended after the built-in rows with anchors resolved', () => {
    const est = withStarters([
      { id: 'isv-forms', name: 'Forms ISV', category: 'isv', monthlyAmount: 1000, from: 'goLive', notes: 'n' },
      { id: 'own-ip', name: 'Our IP', category: 'custom', monthlyAmount: 50, from: 3, to: 'goLive' },
      { id: 'tooling', name: 'Tooling', category: 'payg-ms', monthlyAmount: 5 },
    ]);
    const goLive = Math.min(...est.rollouts.map(goLiveMonth));
    const rows = est.customItems.slice(-3);
    expect(rows).toEqual([
      { id: 'isv-forms', name: 'Forms ISV', category: 'isv', monthlyAmount: 1000, fromMonth: goLive, toMonth: est.horizonMonths, notes: 'n' },
      { id: 'own-ip', name: 'Our IP', category: 'custom', monthlyAmount: 50, fromMonth: 3, toMonth: goLive },
      { id: 'tooling', name: 'Tooling', category: 'payg-ms', monthlyAmount: 5, fromMonth: 1, toMonth: est.horizonMonths },
    ]);
    expect(() => estimateSchema.parse(est)).not.toThrow();
  });

  it('replace a built-in row with the same id, in place', () => {
    const est = withStarters([
      { id: 'example-fabric', name: 'Fabric F64', category: 'payg-ms', monthlyAmount: 8000 },
    ]);
    const fabric = est.customItems.filter((i) => i.id === 'example-fabric');
    expect(fabric).toHaveLength(1);
    expect(fabric[0].name).toBe('Fabric F64');
    expect(est.customItems.at(-1)?.id).toBe('example-fabric');
    expect(est.customItems).toHaveLength(6);
  });

  it('clamp months to the horizon and never end before they start', () => {
    const est = withStarters([
      { id: 'late', name: 'Late', category: 'custom', monthlyAmount: 1, from: 999, to: 2 },
    ]);
    const row = est.customItems.at(-1)!;
    expect(row.fromMonth).toBe(est.horizonMonths);
    expect(row.toMonth).toBe(est.horizonMonths);
  });

  it('refuse duplicate ids and bad anchors on import', () => {
    const dup = { starterItems: [
      { id: 'a', name: 'A', category: 'isv', monthlyAmount: 1 },
      { id: 'a', name: 'B', category: 'isv', monthlyAmount: 1 },
    ] };
    expect(() => parseOverridesJson(JSON.stringify(dup))).toThrow(/unique/);
    const bad = { starterItems: [{ id: 'a', name: 'A', category: 'isv', monthlyAmount: 1, from: 'golive' }] };
    expect(() => parseOverridesJson(JSON.stringify(bad))).toThrow();
  });

  it('leave override files saved before the section existed loadable', () => {
    const old = parseOverridesJson(JSON.stringify({ rules: defaultConfig().rules }));
    expect(effectiveConfig(old).starterItems).toEqual([]);
  });
});
