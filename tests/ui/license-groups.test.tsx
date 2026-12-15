// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import licenses from '../../src/catalog/licenses.json';
import { latestCatalog } from '../../src/model/catalogs';
import type { LicenseStep, LicenseType } from '../../src/engine/types';
import {
  chosenIn,
  groupCount,
  licenseGroups,
  licenseRows,
  listPriceHint,
  stepSummary,
  withChoice,
} from '../../src/ui/inputs/licenseGroups';

const types = licenses.types as LicenseType[];

describe('licenseGroups', () => {
  it('groups in catalog order and hides the combined legacy rows from a new estimate', () => {
    const groups = licenseGroups(types, [{ fromMonth: 1, counts: { erpFull: 100, cePremium: 0 } }]);
    expect(groups.map((g) => g.name)).toEqual([
      'Finance and Operations',
      'Customer Engagement',
      'Any Dynamics 365 app',
      'Power Platform',
    ]);
    const shown = groups.flatMap((g) => g.types.map((t) => t.id));
    expect(shown).not.toContain('cePremium');
    expect(shown).not.toContain('ceEnterprise');
    expect(shown).not.toContain('csProfessional');
    expect(shown.length).toBe(types.length - 3);
    expect(groups[1].types[0].id).toBe('salesPremium');
  });

  it('keeps a legacy row wherever any step of the estimate counts it', () => {
    const groups = licenseGroups(types, [
      { fromMonth: 1, counts: {} },
      { fromMonth: 9, counts: { ceEnterprise: 12 } },
    ]);
    const ce = groups.find((g) => g.name === 'Customer Engagement')!;
    expect(ce.types.map((t) => t.id)).toContain('ceEnterprise');
    expect(ce.types.map((t) => t.id)).not.toContain('cePremium');
    expect(groupCount(ce, { fromMonth: 9, counts: { ceEnterprise: 12, salesPremium: 3, erpFull: 50 } })).toBe(15);
  });

  it('lists a catalog without groups as one flat list, as before grouping existed', () => {
    const flat = types.slice(0, 4).map(({ group: _group, legacy: _legacy, ...rest }) => rest);
    const groups = licenseGroups(flat, [{ fromMonth: 1, counts: {} }]);
    expect(groups).toEqual([{ name: null, types: flat }]);
  });

  it('quotes the list price in the unit it is counted in', () => {
    const price = (id: string) => latestCatalog().entries.find((e) => e.id === id);
    expect(listPriceHint(price('license.salesEnterprise'))).toBe('$105/user');
    expect(listPriceHint(price('license.ceDevice'))).toBe('$160/device');
    expect(listPriceHint(price('license.customerInsights'))).toBe('$1,700/tenant');
    expect(listPriceHint(undefined)).toBe('');
  });
});

describe('license rows and step summary', () => {
  const ce = () =>
    licenseGroups(types, [{ fromMonth: 1, counts: {} }]).find((g) => g.name === 'Customer Engagement')!;
  const ci = () => types.filter((t) => t.choice === 'Customer Insights');

  it('offers Customer Insights as one pick, not a box per price', () => {
    const rows = licenseRows(ce());
    const picks = rows.filter((r) => r.kind === 'choice');
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ name: 'Customer Insights' });
    expect(picks[0].kind === 'choice' && picks[0].types.map((t) => t.id)).toEqual([
      'customerInsights',
      'customerInsightsAttach',
    ]);
    // Every other type is still its own count box, and none is listed twice.
    expect(rows.length).toBe(ce().types.length - 1);
    expect(rows.some((r) => r.kind === 'count' && r.type.choice)).toBe(false);
  });

  it('a pick licenses one alternative and clears the other', () => {
    const base = withChoice({ erpFull: 40 }, ci(), 'customerInsights');
    expect(base).toEqual({ erpFull: 40, customerInsights: 1, customerInsightsAttach: 0 });
    expect(chosenIn(ci(), { fromMonth: 1, counts: base })).toBe('customerInsights');
    const attach = withChoice(base, ci(), 'customerInsightsAttach');
    expect(attach).toEqual({ erpFull: 40, customerInsights: 0, customerInsightsAttach: 1 });
    expect(chosenIn(ci(), { fromMonth: 1, counts: withChoice(attach, ci(), '') })).toBe('');
  });

  it('summarizes a step as licenses and monthly cost', () => {
    const prices = latestCatalog().entries;
    const step = { fromMonth: 9, counts: { erpFull: 40, salesEnterprise: 25, customerInsights: 1 } };
    // 40×210 + 25×105 + 1×1,700
    expect(stepSummary(step, { kind: 'listPrices' }, types, prices)).toEqual({
      licenses: 66,
      monthly: 12_725,
      negotiated: false,
    });
    expect(stepSummary(step, { kind: 'lumpSum', monthlyTotal: 9000 }, types, prices)).toEqual({
      licenses: 66,
      monthly: 9000,
      negotiated: true,
    });
  });
});

describe('Licenses panel', () => {
  let LicensesPanel: typeof import('../../src/ui/inputs/LicensesPanel').LicensesPanel;
  let useStore: typeof import('../../src/ui/store').useStore;

  beforeAll(async () => {
    // src/ui/store.ts reads localStorage at import time.
    window.localStorage.clear();
    ({ LicensesPanel } = await import('../../src/ui/inputs/LicensesPanel'));
    ({ useStore } = await import('../../src/ui/store'));
  });
  beforeEach(() => useStore.getState().reset());
  afterEach(() => cleanup());

  const group = (container: HTMLElement, name: string) =>
    Array.from(container.querySelectorAll<HTMLDetailsElement>('details.license-group')).find(
      (d) => d.querySelector('summary')!.textContent!.startsWith(name),
    )!;

  it('opens the groups an estimate uses and leaves the rest collapsed', () => {
    const { container } = render(<LicensesPanel />);
    // The default estimate counts 100 ERP full users and nothing else.
    expect(group(container, 'Finance and Operations').open).toBe(true);
    expect(group(container, 'Finance and Operations').querySelector('.badge')!.textContent).toBe('100');
    expect(group(container, 'Customer Engagement').open).toBe(false);
    expect(group(container, 'Power Platform').open).toBe(false);
    expect(screen.queryByLabelText('CE Premium (Sales / Customer Service / Contact Center)')).toBeNull();
  });

  it('a count typed into a Customer Engagement row reaches the estimate', () => {
    const { container } = render(<LicensesPanel />);
    fireEvent.change(screen.getByLabelText('Field Service'), { target: { value: '12' } });
    expect(useStore.getState().estimate.licenseSteps[0].counts.fieldService).toBe(12);
    expect(group(container, 'Customer Engagement').querySelector('.badge')!.textContent).toBe('12');
    expect(screen.getByLabelText('Field Service').parentElement!.textContent).toContain('$105/user');
  });

  it('sets each license step apart as a numbered card with its own headline', () => {
    const steps: LicenseStep[] = [
      { fromMonth: 1, counts: {}, costMode: { kind: 'listPrices' } },
      { fromMonth: 9, counts: { erpFull: 40, salesEnterprise: 25 }, costMode: { kind: 'listPrices' } },
      { fromMonth: 13, counts: { erpFull: 60 }, costMode: { kind: 'lumpSum', monthlyTotal: 9000 } },
    ];
    act(() =>
      useStore.getState().update((e) => ({ ...e, startYearMonth: '2027-01', licenseSteps: steps })),
    );
    const { container } = render(<LicensesPanel />);
    const heads = Array.from(container.querySelectorAll('.license-step > .license-step-head'));
    expect(heads.map((h) => h.querySelector('.license-step-title')!.textContent)).toEqual([
      'Step 1',
      'Step 2',
      'Step 3',
    ]);
    expect(heads.map((h) => h.querySelector('.license-step-when')!.textContent)).toEqual([
      'Jan 2027',
      'Sep 2027',
      'Jan 2028',
    ]);
    expect(heads.map((h) => h.querySelector('.license-step-summary')!.textContent)).toEqual([
      'no licenses yet',
      '65 licenses · $11,025/mo at list',
      '60 licenses · $9,000/mo negotiated',
    ]);
    // Each card holds its own rows.
    expect(container.querySelectorAll('.license-step')[1].querySelectorAll('details.license-group').length).toBe(4);
  });

  it('has one Customer Insights control: a pick inside the step', () => {
    const { container } = render(<LicensesPanel />);
    // No estimate-level checkbox on a new estimate, and no count boxes for the two prices.
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(screen.queryByLabelText('Customer Insights (per tenant)')).toBeNull();
    const pick = screen.getByLabelText('Customer Insights') as HTMLSelectElement;
    expect(Array.from(pick.options).map((o) => o.textContent)).toEqual([
      'not licensed',
      'Customer Insights (per tenant) · $1,700/tenant',
      'Customer Insights attach (per tenant) · $1,000/tenant',
    ]);
    fireEvent.change(pick, { target: { value: 'customerInsightsAttach' } });
    const counts = () => useStore.getState().estimate.licenseSteps[0].counts;
    expect(counts()).toMatchObject({ customerInsights: 0, customerInsightsAttach: 1 });
    fireEvent.change(pick, { target: { value: 'customerInsights' } });
    expect(counts()).toMatchObject({ customerInsights: 1, customerInsightsAttach: 0 });
    expect(container.querySelector('.license-step-summary')!.textContent).toBe(
      '101 licenses · $22,700/mo at list',
    );
  });

  it('keeps the old storage switch only for an estimate that has it on', () => {
    act(() => useStore.getState().update((e) => ({ ...e, customerInsightsAddon: true })));
    render(<LicensesPanel />);
    const box = screen.getByLabelText('Customer Insights extra storage') as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(useStore.getState().estimate.customerInsightsAddon).toBe(false);
    expect(screen.queryByLabelText('Customer Insights extra storage')).toBeNull();
  });

  it('shows a combined legacy row for an estimate that counts it', () => {
    act(() =>
      useStore.getState().update((e) => ({
        ...e,
        meta: { ...e.meta, createdAt: '2026-08-01T00:00:00.000Z' },
        licenseSteps: [{ fromMonth: 1, counts: { cePremium: 15 } }],
      })),
    );
    const { container } = render(<LicensesPanel />);
    const legacy = screen.getByLabelText('CE Premium (Sales / Customer Service / Contact Center)');
    expect((legacy as HTMLInputElement).value).toBe('15');
    expect(group(container, 'Customer Engagement').open).toBe(true);
    expect(group(container, 'Finance and Operations').open).toBe(false);
  });
});
