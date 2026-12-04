import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledCatalog } from '../src/model/catalogs';
import { defaultConfig, effectiveConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';
import { parseEstimateJson } from '../src/model/persistence';
import {
  bucketTotals,
  byCategoryMonth,
  computeEstimate,
  grandTotal,
  monthlyTotals,
  parseYearMonth,
  yearBuckets,
} from '../src/engine';
import { buildWorkbook } from '../src/export/xlsx';
import expectedJson from './samples.expected.json';

// samples/ holds the example estimates a new user can open in the tool. They double as
// end-to-end fixtures: each one goes through the real import path, the engine and the
// Excel export, and has to land on the figures in samples.expected.json.
//
// Those figures were worked out by hand from the catalog prices (users × price, packs ×
// price, overage GB × price, tier + overage units, whole months), independently of the
// engine, so they are a check on it and not a snapshot of it. If one stops matching,
// find out which side is wrong; do not paste the engine's new output over it.
//
// A sample is priced on the catalog it pins (`meta.catalogVersion`), like any saved
// estimate, so ADDING a pricing catalog must not move a single figure here. What can
// move them legitimately is a change to the engine or to the unversioned catalogs
// (licenses, environments, rules, commerce); re-derive the figures by hand when that
// happens.
//
// When the estimate shape gains a field, the shape tests below fail until the samples
// carry it (open each in the app and Save JSON). That changes the files, not a figure.

interface Expectation {
  catalogVersion: string;
  grandTotal: number;
  years: { label: string; fromMonth: number; toMonth: number; total: number }[];
  categories: Record<string, number>;
  goLiveMonths: Record<string, number>;
  environments: string[];
  /** Whole-month totals, keyed by 1-based month. */
  monthTotals: Record<string, number>;
  /** Cost line id → amount; `null` means the engine must emit no such line. */
  lines: Record<string, number | null>;
}

const samplesDir = join(__dirname, '..', 'samples');
const files = readdirSync(samplesDir).filter((f) => f.endsWith('.estimate.json'));
const expected = expectedJson as unknown as Record<string, Expectation>;

function open(file: string) {
  const text = readFileSync(join(samplesDir, file), 'utf-8').replace(/\r\n/g, '\n');
  const estimate = parseEstimateJson(text);
  const config = effectiveConfig(null, estimate.meta.catalogVersion);
  return { text, estimate, config, result: computeEstimate(estimate, config) };
}

describe('sample estimates', () => {
  it('every sample has pinned figures, and every pinned entry has a sample', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(expected).sort()).toEqual([...files].sort());
  });

  it.each(files)('%s has the shape the app exports', (file) => {
    const { text, estimate } = open(file);
    const raw = JSON.parse(text) as Record<string, unknown>;
    expect(raw.schemaVersion).toBe(1);
    // Checked on the raw file: after parsing, the schema defaults would hide a gap.
    for (const key of Object.keys(newEstimate(defaultConfig()))) {
      expect(raw, `top-level key "${key}"`).toHaveProperty(key);
    }
    // Accepted on import for old files, never written by the app.
    expect(raw).not.toHaveProperty('standardItems');
    expect(raw).not.toHaveProperty('licenseStartMonth');
    expect(String(estimate.meta.name).trim()).not.toBe('');
  });

  it.each(files)('%s round-trips export → import unchanged', (file) => {
    const { text, estimate } = open(file);
    // Save JSON writes exactly this; a file that differs carries a key the schema
    // strips or lacks one it defaults.
    const exported = JSON.stringify(estimate, null, 2);
    expect(exported).toBe(text.trimEnd());
    expect(parseEstimateJson(exported)).toEqual(estimate);
  });

  it.each(files)('%s is pinned to a bundled catalog', (file) => {
    const { estimate, config } = open(file);
    const pin = estimate.meta.catalogVersion;
    // Not "the latest": a sample keeps its catalog when a newer one is added, which is
    // what keeps the figures below still. The catalog it names can never be deleted.
    expect(bundledCatalog(pin), `catalog ${pin} is no longer bundled`).toBeDefined();
    expect(pin).toBe(expected[file].catalogVersion);
    expect(config.pricing.version).toBe(pin);
  });

  it.each(files)('%s computes without warnings', (file) => {
    const { result } = open(file);
    expect(result.warnings).toEqual([]);
    expect(result.inputWarnings).toEqual([]);
  });

  it.each(files)('%s matches its pinned figures', (file) => {
    const { estimate, result } = open(file);
    const want = expected[file];
    const months = estimate.horizonMonths;
    const monthly = monthlyTotals(result.lines, months);

    expect(grandTotal(monthly)).toBe(want.grandTotal);

    const buckets = yearBuckets(months, parseYearMonth(estimate.startYearMonth));
    const totals = bucketTotals(monthly, buckets);
    expect(
      buckets.map((b, i) => ({ label: b.label, fromMonth: b.from, toMonth: b.to, total: totals[i] })),
    ).toEqual(want.years);

    const categories = Object.fromEntries(
      [...byCategoryMonth(result.lines, months)].map(([cat, arr]) => [cat, grandTotal(arr)]),
    );
    expect(categories).toEqual(want.categories);

    expect(Object.fromEntries(result.goLiveMonths.map((g) => [g.rolloutId, g.month]))).toEqual(
      want.goLiveMonths,
    );
    expect(result.schedule.instances.map((i) => i.id)).toEqual(want.environments);

    for (const [month, total] of Object.entries(want.monthTotals)) {
      expect(monthly[Number(month) - 1], `month ${month} total`).toBe(total);
    }
    for (const [id, amount] of Object.entries(want.lines)) {
      const matches = result.lines.filter((l) => l.id === id);
      if (amount === null) {
        expect(matches, `${id} should not be billed`).toEqual([]);
      } else {
        expect(matches.map((l) => l.amount), id).toEqual([amount]);
      }
    }
  });

  it.each(files)('%s exports a workbook with the same grand total', async (file) => {
    const { estimate, config, result } = open(file);
    const months = estimate.horizonMonths;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbook(estimate, config, result));

    let exported: unknown;
    wb.getWorksheet('Report')!.eachRow((row) => {
      if (row.getCell(1).value === 'Grand total') exported = row.getCell(2 + months).value;
    });
    expect(exported).toBe(grandTotal(monthlyTotals(result.lines, months)));
    expect(exported).toBe(expected[file].grandTotal);
  });
});
