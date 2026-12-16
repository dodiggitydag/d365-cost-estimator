import { describe, expect, it } from 'vitest';
import { bundledCatalog } from '../../src/model/catalogs';
import { priceFreshness } from '../../src/model/freshness';
import type { PriceEntry, PricingCatalog } from '../../src/engine/types';

function entry(id: string, asOf: string, effectiveFrom?: string): PriceEntry {
  return {
    id,
    label: id,
    value: 1,
    currency: 'USD',
    unit: 'mo',
    sourceUrl: 'https://example.com',
    asOf,
    ...(effectiveFrom ? { effectiveFrom } : {}),
  };
}

function catalog(entries: PriceEntry[]): PricingCatalog {
  return { version: '2026-12', asOf: '2026-12-01', sourceUrl: 'https://example.com', entries };
}

describe('priceFreshness', () => {
  it('counts entries verified more than 12 months before today as stale', () => {
    const f = priceFreshness(
      catalog([
        entry('recent', '2026-11-30'),
        entry('exactly-a-year', '2025-12-01'),
        entry('a-year-and-a-day', '2025-11-30'),
        entry('ancient', '2023-06-15'),
      ]),
      '2026-12-01',
    );
    expect(f.count).toBe(4);
    // Oldest first; exactly 12 months ago is not "more than".
    expect(f.stale.map((e) => e.id)).toEqual(['ancient', 'a-year-and-a-day']);
    expect(f.oldestAsOf).toBe('2023-06-15');
    expect(f.future).toEqual([]);
  });

  it('reports an announced price by its effectiveFrom, until it takes effect', () => {
    const pack = entry('pack', '2026-12-01', '2027-01-01');
    const before = priceFreshness(catalog([pack, entry('other', '2026-12-01')]), '2026-12-31');
    expect(before.future).toEqual([{ entry: pack, effectiveFrom: '2027-01-01' }]);
    expect(before.stale).toEqual([]);
    // On the day it takes effect it is simply the price.
    expect(priceFreshness(catalog([pack]), '2027-01-01').future).toEqual([]);
  });

  it('reads an asOf in the future as an effective date, not a verification', () => {
    // How an announced price was entered before effectiveFrom existed; an override
    // saved that way must not be presented as checked on a day that has not come.
    const legacy = entry('pack', '2027-01-01');
    const f = priceFreshness(catalog([legacy, entry('later', '2026-06-01', '2027-06-01')]), '2026-12-01');
    expect(f.future.map((x) => [x.entry.id, x.effectiveFrom])).toEqual([
      ['pack', '2027-01-01'],
      ['later', '2027-06-01'],
    ]);
    expect(f.stale).toEqual([]);
  });

  it('honours the staleness window and month-end clamping', () => {
    const c = catalog([entry('a', '2026-02-28'), entry('b', '2026-03-01')]);
    // Six months before 31 Aug is "31 Feb", clamped to 28 Feb: neither is older.
    expect(priceFreshness(c, '2026-08-31', 6).stale).toEqual([]);
    expect(priceFreshness(c, '2026-09-01', 6).stale.map((e) => e.id)).toEqual(['a']);
    // January minus one month crosses the year boundary.
    expect(priceFreshness(catalog([entry('x', '2025-12-14')]), '2026-01-15', 1).stale).toHaveLength(1);
    expect(priceFreshness(catalog([entry('x', '2025-12-15')]), '2026-01-15', 1).stale).toHaveLength(0);
  });

  it('handles an empty catalog', () => {
    expect(priceFreshness(catalog([]), '2026-12-01')).toEqual({
      count: 0,
      stale: [],
      oldestAsOf: null,
      future: [],
    });
  });

  it('tells the truth about the 2026-12 catalog on the day it was last amended', () => {
    // Refreshed 2026-12-01 with 37 prices; the 19 Customer Engagement and Power Apps
    // ids were added on 2026-12-13. On 2026-12-15, the day this reads it on, the nine
    // Azure / Azure DevOps / sandbox entries last checked in February 2025 were
    // re-confirmed, at unchanged values.
    const catalog2612 = bundledCatalog('2026-12')!;
    const f = priceFreshness(catalog2612, '2026-12-15');
    expect(f.count).toBe(56);
    expect(f.stale).toEqual([]);
    // The oldest check left is the NCE price sheet snapshot.
    expect(f.oldestAsOf).toBe('2026-08-24');
    // The re-check moved dates and notes only: these are the values of catalog 2026-09.
    const was = new Map(bundledCatalog('2026-09')!.entries.map((e) => [e.id, e.value]));
    const rechecked = catalog2612.entries.filter((e) => /^(env|ado|azure)\./.test(e.id));
    expect(rechecked).toHaveLength(9);
    for (const e of rechecked) expect([e.id, e.value]).toEqual([e.id, was.get(e.id)]);
    expect(f.future.map((x) => [x.entry.id, x.effectiveFrom])).toEqual([
      ['copilotstudio.pack', '2027-01-01'],
    ]);
  });
});
