import { describe, expect, it } from 'vitest';
import type { CostLine, ItemCategory } from '../src/engine/types';
import {
  bucketTotals,
  byCategoryMonth,
  computeEstimate,
  grandTotal,
  linesFor,
  linesTotal,
  monthlyTotals,
  yearBuckets,
} from '../src/engine';
import { defaultConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';

function line(
  id: string,
  month: number,
  amount: number,
  category: ItemCategory = 'licensing-ms',
  envInstanceId?: string,
): CostLine {
  return {
    id,
    label: id,
    category,
    envInstanceId,
    month,
    amount,
    trace: { priceRefs: [], formula: '', inputs: {} },
  };
}

const lines: CostLine[] = [
  line('a', 1, 10),
  line('b', 12, 20),
  line('c', 13, 30),
  line('d', 24, 40, 'isv'),
  line('e', 25, 50, 'licensing-ms', 'prod'),
  line('f', 13, 60, 'isv', 'prod'),
];
const ids = (ls: CostLine[]) => ls.map((l) => l.id);

describe('linesFor', () => {
  it('returns everything for an empty filter', () => {
    expect(ids(linesFor(lines, {}))).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('keeps the single-month, category and environment filters', () => {
    expect(ids(linesFor(lines, { month: 13 }))).toEqual(['c', 'f']);
    expect(ids(linesFor(lines, { category: 'isv' }))).toEqual(['d', 'f']);
    expect(ids(linesFor(lines, { envInstanceId: 'prod' }))).toEqual(['e', 'f']);
    // null = tenant-level lines only.
    expect(ids(linesFor(lines, { envInstanceId: null }))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('filters an inclusive month range', () => {
    expect(ids(linesFor(lines, { fromMonth: 13, toMonth: 24 }))).toEqual(['c', 'd', 'f']);
    // Both ends are inclusive.
    expect(ids(linesFor(lines, { fromMonth: 12, toMonth: 13 }))).toEqual(['b', 'c', 'f']);
    expect(ids(linesFor(lines, { fromMonth: 12, toMonth: 12 }))).toEqual(['b']);
  });

  it('treats a missing end of the range as open', () => {
    expect(ids(linesFor(lines, { fromMonth: 24 }))).toEqual(['d', 'e']);
    expect(ids(linesFor(lines, { toMonth: 12 }))).toEqual(['a', 'b']);
  });

  it('combines a range with category and environment', () => {
    expect(ids(linesFor(lines, { fromMonth: 13, toMonth: 24, category: 'isv' }))).toEqual([
      'd',
      'f',
    ]);
    expect(
      ids(linesFor(lines, { fromMonth: 13, toMonth: 24, category: 'isv', envInstanceId: 'prod' })),
    ).toEqual(['f']);
    expect(ids(linesFor(lines, { fromMonth: 30, toMonth: 36 }))).toEqual([]);
  });
});

describe('linesTotal', () => {
  it('is zero for no lines', () => {
    expect(linesTotal([])).toBe(0);
  });

  it('rounds per month like the displayed figures, not once at the end', () => {
    // Three sub-cent amounts in one month: accumulated with per-step rounding (as
    // monthlyTotals does) they stay 0.00, where a single sum-then-round gives 0.01.
    const subCent = [line('x', 1, 0.004), line('y', 1, 0.004), line('z', 1, 0.004)];
    expect(linesTotal(subCent)).toBe(0);
    expect(linesTotal(subCent)).toBe(grandTotal(monthlyTotals(subCent, 1)));
  });

  // The explanation drawer totals with linesFor + linesTotal; the dashboard table shows
  // bucketTotals of byCategoryMonth / monthlyTotals. The two must agree for every cell.
  it.each([
    ['elapsed', null],
    ['calendar', { y: 2026, m: 10 }],
  ] as const)('matches every Category × year figure (%s years)', (_mode, start) => {
    const config = defaultConfig();
    const estimate = newEstimate(config);
    const result = computeEstimate(estimate, config);
    const months = estimate.horizonMonths;
    const buckets = yearBuckets(months, start);
    expect(buckets.length).toBeGreaterThan(1);

    const categories = byCategoryMonth(result.lines, months);
    expect(categories.size).toBeGreaterThan(1);
    for (const [category, arr] of categories) {
      bucketTotals(arr, buckets).forEach((shown, i) => {
        const { from, to } = buckets[i];
        expect(linesTotal(linesFor(result.lines, { category, fromMonth: from, toMonth: to }))).toBe(
          shown,
        );
      });
      expect(linesTotal(linesFor(result.lines, { category }))).toBe(grandTotal(arr));
    }

    const monthly = monthlyTotals(result.lines, months);
    bucketTotals(monthly, buckets).forEach((shown, i) => {
      const { from, to } = buckets[i];
      expect(linesTotal(linesFor(result.lines, { fromMonth: from, toMonth: to }))).toBe(shown);
    });
    expect(linesTotal(result.lines)).toBe(grandTotal(monthly));
  });
});
