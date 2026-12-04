import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { defaultConfig } from '../src/model/config';
import { newEstimate } from '../src/model/estimate';
import { computeEstimate } from '../src/engine';
import { buildWorkbook } from '../src/export/xlsx';
import type { Estimate } from '../src/engine/types';

const config = defaultConfig();

/** Column A of the Assumptions sheet, one entry per row. */
async function assumptionRows(est: Estimate): Promise<string[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(est, config, computeEstimate(est, config)));
  const rows: string[] = [];
  wb.getWorksheet('Assumptions')!.eachRow({ includeEmpty: true }, (row) => {
    rows.push(String(row.getCell(1).value ?? ''));
  });
  return rows;
}

describe('xlsx export: input warnings', () => {
  it('a healthy estimate carries no input-warning block', async () => {
    const rows = await assumptionRows(newEstimate(config));
    expect(rows.some((r) => r.includes('INPUT WARNINGS'))).toBe(false);
  });

  it('input warnings travel with the workbook, before the price table', async () => {
    const est = newEstimate(config);
    est.licenseSteps = [{ fromMonth: 1, counts: { erpFul: 500 } }];
    est.customItems.push({
      id: 'isv-1', name: 'Tax engine', category: 'isv', monthlyAmount: 900, fromMonth: 20, toMonth: 10,
    });
    const rows = await assumptionRows(est);

    const header = rows.indexOf('INPUT WARNINGS (2)');
    expect(header).toBeGreaterThan(0);
    expect(rows[header + 1]).toContain('License id “erpFul”');
    expect(rows[header + 2]).toContain('Cost item “Tax engine” runs month 20 → 10');
    expect(rows[header + 3]).toBe('');
    expect(rows.indexOf('Price')).toBeGreaterThan(header);
    // No schedule problem here, so no schedule block.
    expect(rows.some((r) => r.includes('SCHEDULE WARNINGS'))).toBe(false);
  });

  it('sits next to the schedule-warnings block when both exist', async () => {
    const est = newEstimate(config);
    // Prepare before Implement: several environments end up with no months.
    est.rollouts[0].phases = [
      { id: 'p1', kind: 'implement', name: 'Implement', startMonth: 20, lengthMonths: 4 },
      { id: 'p2', kind: 'prepare', name: 'Prepare', startMonth: 5, lengthMonths: 2 },
      { id: 'p3', kind: 'operate', name: 'Operate', startMonth: 24, lengthMonths: 13 },
    ];
    est.commerceScaleUnits = [{ id: 'csu-1', tier: 'standrd', count: 1, fromMonth: 1, toMonth: 36 }];
    const rows = await assumptionRows(est);

    const schedule = rows.findIndex((r) => r.startsWith('SCHEDULE WARNINGS'));
    const input = rows.indexOf('INPUT WARNINGS (1)');
    expect(schedule).toBeGreaterThan(0);
    expect(input).toBeGreaterThan(schedule);
    expect(rows[input + 1]).toContain('“standrd”');
    // The schedule block lists only schedule messages.
    expect(rows.slice(schedule + 1, input).some((r) => r.includes('standrd'))).toBe(false);
  });
});
