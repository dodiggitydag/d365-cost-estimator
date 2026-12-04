import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { latestCatalog } from '../src/model/catalogs';
import { defaultConfig, effectiveConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';
import { parseEstimateJson } from '../src/model/persistence';
import { computeEstimate, grandTotal, monthlyTotals } from '../src/engine';
import { buildWorkbook } from '../src/export/xlsx';

const NL = String.fromCharCode(10);

describe('xlsx export', () => {
  it('Report sheet grand total matches the engine', async () => {
    const config = defaultConfig();
    const est = newEstimate(config);
    est.licenseCostMode = { kind: 'lumpSum', monthlyTotal: 5000 };
    const result = computeEstimate(est, config);
    const engineTotal = grandTotal(monthlyTotals(result.lines, est.horizonMonths));

    const buffer = await buildWorkbook(est, config, result);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const report = wb.getWorksheet('Report')!;
    let grandRow: ExcelJS.Row | undefined;
    report.eachRow((row) => {
      if (row.getCell(1).value === 'Grand total') grandRow = row;
    });
    expect(grandRow).toBeDefined();
    const exported = grandRow!.getCell(2 + est.horizonMonths).value as number;
    expect(exported).toBeCloseTo(engineTotal, 2);

    // Sheets present
    for (const name of ['Inputs', 'Schedule', 'Worksheet', 'Report', 'By Environment', 'Assumptions']) {
      expect(wb.getWorksheet(name), name).toBeDefined();
    }

    // Disclaimer present on Assumptions
    const assumptions = wb.getWorksheet('Assumptions')!;
    expect(String(assumptions.getRow(1).getCell(1).value)).toContain('BUDGETARY');
    // A healthy estimate carries no warning block
    let text = '';
    assumptions.eachRow((row) => {
      text += String(row.getCell(1).value ?? '') + NL;
    });
    expect(text).not.toContain('SCHEDULE WARNINGS');
  });

  it('schedule warnings travel with the workbook', async () => {
    const config = defaultConfig();
    const est = newEstimate(config);
    // Prepare before Implement: several environments end up with no months.
    est.rollouts[0].phases = [
      { id: 'p1', kind: 'implement', name: 'Implement', startMonth: 20, lengthMonths: 4 },
      { id: 'p2', kind: 'prepare', name: 'Prepare', startMonth: 5, lengthMonths: 2 },
      { id: 'p3', kind: 'operate', name: 'Operate', startMonth: 24, lengthMonths: 13 },
    ];
    const result = computeEstimate(est, config);
    expect(result.warnings.length).toBeGreaterThan(0);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbook(est, config, result));
    let text = '';
    wb.getWorksheet('Assumptions')!.eachRow((row) => {
      text += String(row.getCell(1).value ?? '') + NL;
    });
    expect(text).toContain('SCHEDULE WARNINGS');
    expect(text).toContain('no active months');
  });

  /** Column B of the Inputs row labelled `key`. */
  async function inputsValue(buffer: ArrayBuffer, key: string): Promise<string> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    let found: string | undefined;
    wb.getWorksheet('Inputs')!.eachRow((row) => {
      if (row.getCell(1).value === key) found = String(row.getCell(2).value);
    });
    expect(found, `Inputs row "${key}"`).toBeDefined();
    return found!;
  }

  it('Inputs names the catalog the numbers were priced on', async () => {
    // A frozen export pinned to 2026-09, opened and exported the way the app does it.
    const est = parseEstimateJson(
      readFileSync(join(__dirname, 'compat', 'fixtures', '2026-09-step-cost-mode.estimate.json'), 'utf-8'),
    );
    const config = effectiveConfig(null, est.meta.catalogVersion);
    const buffer = await buildWorkbook(est, config, computeEstimate(est, config));
    const pricedOn = await inputsValue(buffer, 'Priced on catalog');
    expect(pricedOn.startsWith('2026-09 (refreshed 2026-09-01)')).toBe(true);
    expect(pricedOn).toContain(`${latestCatalog().version} is newer and was not applied`);

    // The prices on the Assumptions sheet are that catalog's: the pack at $200.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    let pack: ExcelJS.Row | undefined;
    wb.getWorksheet('Assumptions')!.eachRow((row) => {
      if (String(row.getCell(1).value).startsWith('Microsoft Copilot Studio capacity pack')) pack = row;
    });
    expect(pack!.getCell(2).value).toBe(200);
  });

  it('Inputs never prints a catalog version the prices did not come from', async () => {
    // The old sheet printed meta.catalogVersion verbatim beside the bundled prices.
    const latest = latestCatalog();
    const est = { ...newEstimate(defaultConfig()), meta: { name: 'x', createdAt: '', catalogVersion: '2031-06' } };
    const config = effectiveConfig(null, est.meta.catalogVersion);
    const pricedOn = await inputsValue(
      await buildWorkbook(est, config, computeEstimate(est, config)),
      'Priced on catalog',
    );
    expect(pricedOn.startsWith(`${latest.version} (refreshed ${latest.asOf})`)).toBe(true);
    expect(pricedOn).toContain('the estimate names 2031-06, which this build does not carry');

    const current = newEstimate(defaultConfig());
    expect(
      await inputsValue(
        await buildWorkbook(current, defaultConfig(), computeEstimate(current, defaultConfig())),
        'Priced on catalog',
      ),
    ).toBe(`${latest.version} (refreshed ${latest.asOf})`);
  });

  it('the Assumptions price table dates an announced price', async () => {
    // 2026-12 by name: its pack entry is the announced $250, effective 2027-01-01.
    const config = effectiveConfig(null, '2026-12');
    const est = newEstimate(config);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbook(est, config, computeEstimate(est, config)));
    const rows: ExcelJS.Row[] = [];
    wb.getWorksheet('Assumptions')!.eachRow((row) => {
      rows.push(row);
    });
    const header = rows.find((r) => r.getCell(1).value === 'Price')!;
    expect([1, 2, 3, 4, 5, 6].map((c) => header.getCell(c).value)).toEqual([
      'Price',
      'Value',
      'Unit',
      'Source',
      'As of',
      'Effective from',
    ]);
    const priceRows = rows.filter((r) => r.number > header.number);
    expect(priceRows.length).toBe(config.pricing.entries.length);
    const pack = priceRows.find((r) => String(r.getCell(1).value).startsWith('Microsoft Copilot Studio capacity pack'))!;
    expect(pack.getCell(2).value).toBe(250);
    expect(pack.getCell(5).value).toBe('2026-12-01');
    expect(pack.getCell(6).value).toBe('2027-01-01');
    // Every other price is in effect: the column is blank for it.
    const dated = priceRows.filter((r) => r.getCell(6).value);
    expect(dated).toEqual([pack]);
  });
});
