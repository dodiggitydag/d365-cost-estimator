// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import licenses from '../../src/catalog/licenses.json';
import { latestCatalog } from '../../src/model/catalogs';
import type { LicenseType } from '../../src/engine/types';
import { groupCount, licenseGroups, listPriceHint } from '../../src/ui/inputs/licenseGroups';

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
