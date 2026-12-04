import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/model/config';
import { newEstimate } from '../../src/model/estimate';
import { computeCopilot } from '../../src/engine/copilot';
import { priceEntry } from '../../src/engine/catalogUtil';

// Packs are bought whole. Entitled credits and owned packs are netted against demand
// in credits, and only the shortfall is rounded up:
//   entitled credits = (attach + cePremium + erpPremium) × 1000
//   additional packs = ROUNDUP(MAX(credits − entitled − owned × 25000, 0) / 25000)
//   additional $     = additional packs × pack price
// This is the one formula that no longer matches the source workbook (rows 197–208),
// which rounded the gross demand up and then subtracted a fractional entitlement,
// billing part-packs. The entitlement side (which licenses grant credits) still does.
// The tests read the pack price from the catalog so a price refresh
// (docs/update-prices.md) does not break the formula check.

describe('Copilot Studio packs (whole packs)', () => {
  const config = defaultConfig();
  const packPrice = priceEntry(config.pricing, config.licenses.copilot.packPriceId).value;

  function packsFor(credits: number, premiumUsers: number, owned = 0) {
    const est = newEstimate(config);
    est.licenseSteps = [{ fromMonth: 1, counts: { erpPremium: premiumUsers } }];
    est.copilotAgents = [
      { id: 'a1', name: 'Agent 1', creditsPerMonth: credits, fromMonth: 1, toMonth: 1 },
    ];
    est.copilotPacksOwned = owned;
    const { months, lines } = computeCopilot(est, config);
    return { month: months[0], line: lines.find((l) => l.month === 1) };
  }

  it('nets out entitlement first, then rounds the shortfall up to whole packs', () => {
    const est = newEstimate(config);
    est.licenseSteps = [{ fromMonth: 1, counts: { erpPremium: 10 } }]; // 10,000 credits = 0.4 packs
    est.copilotAgents = [
      { id: 'a1', name: 'Agent 1', creditsPerMonth: 30000, fromMonth: 1, toMonth: 12 },
    ];
    est.copilotPacksOwned = 0;
    const { months, lines } = computeCopilot(est, config);
    const m1 = months.find((m) => m.month === 1)!;
    expect(m1.packsRequired).toBe(2); // ceil(30000/25000)
    expect(m1.entitledPacks).toBeCloseTo(0.4, 6); // stays fractional for display
    // 30,000 − 10,000 = 20,000 credits short → 1 pack (the workbook billed 1.6).
    expect(m1.additionalPacks).toBe(1);
    expect(packPrice).toBeGreaterThan(0);
    expect(m1.cost).toBe(packPrice);
    expect(lines.find((l) => l.month === 1)?.amount).toBe(packPrice);
  });

  it('never bills a fraction of a pack', () => {
    // 60,000 − 10,000 entitled = 50,000 credits → exactly 2 packs (the workbook: 2.6).
    const { month, line } = packsFor(60000, 10);
    expect(month.additionalPacks).toBe(2);
    expect(month.cost).toBe(2 * packPrice);
    // The trace shows the netting in credits (numbers formatted as the engine does).
    const n = (v: number) => v.toLocaleString();
    expect(line?.trace.formula).toContain(
      `ROUNDUP(MAX(${n(60000)} credits − ${n(10000)} entitled − 0 owned × ${n(25000)}, 0) ÷ ${n(25000)}) = 2 whole packs`,
    );
    expect(line?.trace.inputs['additional packs']).toBe(2);
    // One credit past an exact multiple buys the next whole pack.
    expect(packsFor(60001, 10).month.additionalPacks).toBe(3);
    // A single credit of shortfall is still a whole pack.
    expect(packsFor(10001, 10).month.additionalPacks).toBe(1);
    for (const credits of [1, 9999, 25000, 31250, 60000, 99999, 125000]) {
      expect(Number.isInteger(packsFor(credits, 7).month.additionalPacks)).toBe(true);
    }
  });

  it('owned packs are netted in credits before rounding', () => {
    // 60,000 − 10,000 entitled − 1 × 25,000 owned = 25,000 → 1 pack.
    expect(packsFor(60000, 10, 1).month.additionalPacks).toBe(1);
    // Entitlement and owned packs together cover demand: nothing to buy, no line.
    const covered = packsFor(60000, 10, 2);
    expect(covered.month.additionalPacks).toBe(0);
    expect(covered.month.cost).toBe(0);
    expect(covered.line).toBeUndefined();
    // Over-covered demand floors at zero rather than going negative.
    expect(packsFor(20000, 50, 3).month.additionalPacks).toBe(0);
  });

  it('floating-point noise does not push an exact multiple up a pack', () => {
    // 2.3 owned packs × 25,000 evaluates to 57,499.99999999999, so the shortfall
    // lands a hair above 50,000 credits; a bare Math.ceil would buy a third pack.
    expect(2.3 * 25000).not.toBe(57500);
    const { month } = packsFor(107500, 0, 2.3);
    expect(month.additionalPacks).toBe(2);
    expect(month.cost).toBe(2 * packPrice);
  });

  it('attach licenses count toward entitlement (workbook H206)', () => {
    const est = newEstimate(config);
    est.licenseSteps = [
      { fromMonth: 1, counts: { attach: 25, cePremium: 15, erpPremium: 10 } },
    ]; // 50 × 1000 credits = 2 packs entitled
    est.copilotAgents = [
      { id: 'a1', name: 'Agent 1', creditsPerMonth: 50000, fromMonth: 1, toMonth: 1 },
    ];
    const { months } = computeCopilot(est, config);
    expect(months[0].packsRequired).toBe(2);
    expect(months[0].entitledPacks).toBe(2);
    expect(months[0].cost).toBe(0);
  });

  it('agents outside their window cost nothing', () => {
    const est = newEstimate(config);
    est.copilotAgents = [
      { id: 'a1', name: 'Agent 1', creditsPerMonth: 30000, fromMonth: 5, toMonth: 6 },
    ];
    const { months } = computeCopilot(est, config);
    expect(months.map((m) => m.month)).toEqual([5, 6]);
  });
});
