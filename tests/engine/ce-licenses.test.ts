import { describe, expect, it } from 'vitest';
import licenses from '../../src/catalog/licenses.json';
import { latestCatalog } from '../../src/model/catalogs';
import { defaultConfig } from '../../src/model/config';
import { newEstimate } from '../../src/model/estimate';
import { computeCopilot } from '../../src/engine/copilot';
import { computeLicensing } from '../../src/engine/licensing';
import { includedGB } from '../../src/engine/storage';
import { inputWarnings } from '../../src/engine/warnings';
import type { Estimate, LicenseType, StoragePool } from '../../src/engine/types';

// Customer Engagement and Power Apps licenses. Every expected figure is read from the
// December 2026 Dynamics 365 and Power Platform licensing guides (the entitlement
// table of each app, and "Default subscription capacity included per tenant").

const config = defaultConfig();
const types = licenses.types as LicenseType[];

function estimateWith(counts: Record<string, number>): Estimate {
  const est = newEstimate(config);
  est.licenseSteps = [{ fromMonth: 1, counts, costMode: { kind: 'listPrices' } }];
  est.horizonMonths = 1;
  return est;
}

const included = (counts: Record<string, number>, pool: StoragePool) =>
  includedGB(estimateWith(counts), config, 1, pool);

const DATAVERSE: StoragePool[] = ['dvData', 'dvFile', 'dvLog'];
const gb = (counts: Record<string, number>) => DATAVERSE.map((p) => included(counts, p).total);

describe('license catalog: Customer Engagement and Power Apps', () => {
  it('lists every app the guides sell, each with a list price', () => {
    const prices = new Map(latestCatalog().entries.map((e) => [e.id, e]));
    const expected: Record<string, [number, string]> = {
      salesPremium: [150, 'user/mo'],
      salesEnterprise: [105, 'user/mo'],
      salesProfessional: [65, 'user/mo'],
      customerServicePremium: [195, 'user/mo'],
      customerServiceEnterprise: [105, 'user/mo'],
      customerServiceProfessional: [50, 'user/mo'],
      contactCenter: [110, 'user/mo'],
      contactCenterDigital: [95, 'user/mo'],
      contactCenterVoice: [95, 'user/mo'],
      fieldService: [105, 'user/mo'],
      fieldServiceContractor: [50, 'user/mo'],
      projectOperations: [135, 'user/mo'],
      customerInsights: [1700, 'mo'],
      customerInsightsAttach: [1000, 'mo'],
      ceAttach: [20, 'user/mo'],
      ceDevice: [160, 'device/mo'],
      powerAppsPremium: [20, 'user/mo'],
      powerAppsPremiumVolume: [12, 'user/mo'],
      powerAppsPerAppPayg: [10, 'user/mo'],
    };
    for (const [id, [value, unit]] of Object.entries(expected)) {
      const type = types.find((t) => t.id === id);
      expect(type, id).toBeDefined();
      expect(prices.get(type!.priceId!), id).toMatchObject({ value, unit });
    }
  });

  it('puts every type in a group and keeps the combined rows as legacy', () => {
    for (const t of types) expect(t.group, t.id).toBeTruthy();
    expect(types.filter((t) => t.legacy).map((t) => t.id)).toEqual([
      'cePremium',
      'ceEnterprise',
      'csProfessional',
    ]);
    expect([...new Set(types.map((t) => t.group))]).toEqual([
      'Finance and Operations',
      'Customer Engagement',
      'Any Dynamics 365 app',
      'Power Platform',
    ]);
  });

  it('every tenant base names license types that exist', () => {
    const ids = new Set(types.map((t) => t.id));
    for (const base of licenses.tenantBases) {
      for (const id of base.ifAnyOf) expect(ids.has(id), `${base.id}: ${id}`).toBe(true);
    }
  });
});

describe('Dataverse entitlement from Customer Engagement licenses', () => {
  it('Sales, Customer Service and Field Service Enterprise: 30 / 40 / 2 plus 250 MB and 2 GB a user', () => {
    expect(gb({ salesEnterprise: 100 })).toEqual([30 + 25, 40 + 200, 2]);
    expect(gb({ customerServiceEnterprise: 40 })).toEqual([30 + 10, 40 + 80, 2]);
    expect(gb({ fieldService: 20 })).toEqual([30 + 5, 40 + 40, 2]);
    expect(included({ salesEnterprise: 100 }, 'dvData').parts).toMatchObject({
      'tenant base (base-ce)': 30,
    });
  });

  it('Sales Premium: 45 / 60 / 2 plus 500 MB and 2 GB a user', () => {
    expect(gb({ salesPremium: 100 })).toEqual([45 + 50, 60 + 200, 2]);
  });

  it('Customer Service Premium and Contact Center Voice accrue 35 GB of file a user', () => {
    expect(gb({ customerServicePremium: 10 })).toEqual([30 + 2.5, 40 + 350, 2]);
    expect(gb({ contactCenter: 10 })).toEqual([30 + 2.5, 40 + 350, 2]);
    expect(gb({ contactCenterVoice: 10 })).toEqual([30 + 2.5, 40 + 350, 2]);
    expect(gb({ contactCenterDigital: 10 })).toEqual([30 + 2.5, 40 + 20, 2]);
  });

  it('Professional users get the tenant default and accrue nothing', () => {
    expect(gb({ salesProfessional: 500 })).toEqual([30, 40, 2]);
    expect(gb({ customerServiceProfessional: 500 })).toEqual([30, 40, 2]);
  });

  it('contractor, attach and device licenses bring no capacity at all', () => {
    expect(gb({ fieldServiceContractor: 50, ceAttach: 50, ceDevice: 50 })).toEqual([0, 0, 0]);
  });

  it('Customer Insights is a tenant default (45 / 60 / 4), base or attach', () => {
    expect(gb({ customerInsights: 1 })).toEqual([45, 60, 4]);
    expect(gb({ customerInsightsAttach: 1 })).toEqual([45, 60, 4]);
  });

  it('Power Apps Premium: 20 / 20 / 2 plus 250 MB and 2 GB a user; pay-as-you-go accrues nothing', () => {
    expect(gb({ powerAppsPremium: 40 })).toEqual([20 + 10, 20 + 80, 2]);
    expect(gb({ powerAppsPremiumVolume: 2000 })).toEqual([20 + 500, 20 + 4000, 2]);
    expect(gb({ powerAppsPerAppPayg: 300 })).toEqual([0, 0, 0]);
  });

  it('Project Operations accrues Operations storage like an ERP full user', () => {
    const counts = { projectOperations: 20 };
    expect(included(counts, 'fscmData').total).toBe(90 + 20 * 5);
    expect(included(counts, 'fscmFile').total).toBe(80 + 20 * 5);
    expect(included(counts, 'dvLog').total).toBe(2);
  });
});

describe('tenant defaults across products', () => {
  it('do not add up: each pool takes the largest default present', () => {
    // Finance Premium brings Operations 125 / 110 and log 3; Sales Premium brings the
    // larger Dataverse default (45 / 60). Power Apps Premium's 20 / 20 adds nothing.
    const counts = { erpPremium: 10, salesPremium: 20, powerAppsPremium: 30 };
    expect(included(counts, 'fscmData').total).toBe(125 + 10 * 10);
    expect(included(counts, 'fscmFile').total).toBe(110 + 10 * 10);
    expect(included(counts, 'dvData').total).toBe(45 + 10 * 0.5 + 20 * 0.5 + 30 * 0.25);
    expect(included(counts, 'dvFile').total).toBe(60 + 10 * 3 + 20 * 2 + 30 * 2);
    expect(included(counts, 'dvLog').total).toBe(3);
    // The explain drawer names the base each pool's default came from.
    expect(included(counts, 'fscmData').parts).toHaveProperty('tenant base (base-erp-premium)', 125);
    expect(included(counts, 'dvData').parts).toHaveProperty('tenant base (base-ce-sales-premium)', 45);
  });

  it('Customer Insights lifts only the log default over Sales Premium', () => {
    const counts = { salesPremium: 5, customerInsights: 1 };
    expect(gb(counts)).toEqual([45 + 2.5, 60 + 10, 4]);
    // Equal figures keep the earlier base, so the label does not flip between them.
    expect(included(counts, 'dvData').parts).toHaveProperty('tenant base (base-ce-sales-premium)', 45);
    expect(included(counts, 'dvLog').parts).toHaveProperty('tenant base (base-customer-insights)', 4);
  });

  it('an F&SCM-only estimate is entitled exactly as before', () => {
    // The two original bases, first match wins: unchanged by the per-pool rule.
    const premium = { erpPremium: 10, erpFull: 100 };
    expect(included(premium, 'fscmData').parts).toHaveProperty('tenant base (base-erp-premium)', 125);
    expect(included(premium, 'dvData').parts).toHaveProperty('tenant base (base-erp-premium)', 30);
    expect(included(premium, 'dvLog').total).toBe(3);
    expect(included({ erpFull: 100 }, 'dvLog').parts).toHaveProperty('tenant base (base-erp-full)', 2);
  });

  it('the combined legacy rows still bring no storage and no tenant default', () => {
    // Estimates saved with these ids must keep the totals they were saved with.
    expect(gb({ cePremium: 100, ceEnterprise: 100, csProfessional: 100 })).toEqual([0, 0, 0]);
    expect(gb({ erpFull: 10, cePremium: 100 })).toEqual([30 + 2.5, 40 + 20, 2]);
  });
});

describe('pricing Customer Engagement and Power Apps subscriptions', () => {
  it('prices each license at its own list price', () => {
    const est = estimateWith({
      salesPremium: 25,
      customerServicePremium: 10,
      contactCenterVoice: 4,
      fieldService: 12,
      fieldServiceContractor: 6,
      projectOperations: 20,
      customerInsights: 1,
      ceAttach: 5,
      ceDevice: 3,
      powerAppsPremium: 30,
      powerAppsPerAppPayg: 50,
    });
    const lines = computeLicensing(est, config);
    const amount = (id: string) => lines.find((l) => l.id === `cals.${id}.m1`)?.amount;
    expect(amount('salesPremium')).toBe(25 * 150);
    expect(amount('customerServicePremium')).toBe(10 * 195);
    expect(amount('contactCenterVoice')).toBe(4 * 95);
    expect(amount('fieldService')).toBe(12 * 105);
    expect(amount('fieldServiceContractor')).toBe(6 * 50);
    expect(amount('projectOperations')).toBe(20 * 135);
    expect(amount('customerInsights')).toBe(1700);
    expect(amount('ceAttach')).toBe(5 * 20);
    expect(amount('ceDevice')).toBe(3 * 160);
    expect(amount('powerAppsPremium')).toBe(30 * 20);
    expect(amount('powerAppsPerAppPayg')).toBe(50 * 10);
    expect(lines.reduce((sum, l) => sum + l.amount, 0)).toBe(13_720);
    expect(inputWarnings(est, config)).toEqual([]);
  });

  it('says what is being counted: users, devices or tenant licenses', () => {
    const lines = computeLicensing(
      estimateWith({ salesEnterprise: 2, ceDevice: 3, customerInsights: 1, device: 4 }),
      config,
    );
    const formula = (id: string) => lines.find((l) => l.id === `cals.${id}.m1`)!.trace.formula;
    expect(formula('salesEnterprise')).toBe('2 users × $105.00/user/mo = $210.00');
    expect(formula('ceDevice')).toBe('3 devices × $160.00/device/mo = $480.00');
    expect(formula('customerInsights')).toBe('1 tenant licenses × $1,700.00/tenant/mo = $1,700.00');
    expect(formula('device')).toBe('4 devices × $85.00/device/mo = $340.00');
  });

  it('Sales Premium and Customer Service Premium each bring 1,000 Copilot Credits a user', () => {
    const est = estimateWith({ salesPremium: 25, customerServicePremium: 10, salesEnterprise: 50, ceAttach: 40 });
    est.copilotAgents = [{ id: 'a', name: 'Agent', creditsPerMonth: 60_000, fromMonth: 1, toMonth: 1 }];
    const { months } = computeCopilot(est, config);
    // 35,000 entitled of 60,000 needed: one whole pack covers the other 25,000.
    expect(months[0].entitledPacks).toBe(35_000 / 25_000);
    expect(months[0].additionalPacks).toBe(1);
  });
});
