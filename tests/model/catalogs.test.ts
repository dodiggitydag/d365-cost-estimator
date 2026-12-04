import { describe, expect, it } from 'vitest';
import {
  bundledCatalog,
  bundledCatalogs,
  catalogPin,
  latestCatalog,
  priceChanges,
  priceCustomizations,
  resolvePricing,
} from '../../src/model/catalogs';
import { defaultConfig, effectiveConfig } from '../../src/model/config';
import { newEstimate } from '../../src/model/estimate';
import { configOverridesSchema, pricingCatalogSchema } from '../../src/model/schemas';
import { computeEstimate, priceEntry } from '../../src/engine';
import type { PriceEntry, PricingCatalog } from '../../src/engine/types';

// Catalogs are named explicitly (2026-09 against 2026-12) so these keep meaning the
// same thing after a newer one is added; only the tests about "the latest" ask for it.
const PACK = 'copilotstudio.pack';

/** A bundled catalog the way an override holds it: through the schema, detached. */
function asOverride(version: string): PricingCatalog {
  return pricingCatalogSchema.parse(structuredClone(bundledCatalog(version))) as PricingCatalog;
}

function withValue(catalog: PricingCatalog, id: string, value: number): PricingCatalog {
  return {
    ...catalog,
    entries: catalog.entries.map((e) => (e.id === id ? { ...e, value } : e)),
  };
}

function value(pricing: PricingCatalog, id: string): number {
  return priceEntry(pricing, id).value;
}

describe('bundled catalogs', () => {
  it('carries every version that was ever published', () => {
    const versions = bundledCatalogs().map((c) => c.version);
    for (const v of ['2025-12', '2026-08', '2026-09', '2026-12']) {
      expect(versions, v).toContain(v);
    }
    expect(latestCatalog().version).toBe([...versions].sort().pop());
  });

  it('hands out a detached copy, so a caller cannot corrupt the bundle', () => {
    const { pricing } = resolvePricing();
    pricing.entries[0].value = -1;
    expect(resolvePricing().pricing.entries[0].value).not.toBe(-1);
    expect(latestCatalog().entries[0].value).not.toBe(-1);
  });
});

describe('catalogPin', () => {
  const latest = latestCatalog().version;

  it('prices a new or current estimate on the latest catalog', () => {
    expect(catalogPin(undefined)).toMatchObject({ version: latest, status: 'latest' });
    expect(catalogPin(latest)).toMatchObject({ version: latest, status: 'latest' });
  });

  it('keeps an estimate on an older bundled catalog', () => {
    expect(catalogPin('2026-09')).toEqual({
      requested: '2026-09',
      version: '2026-09',
      latest,
      status: 'older',
    });
  });

  it('falls back to the latest for a catalog this build does not carry', () => {
    // Hand-written, or saved by a newer build than the one opening it.
    for (const unknown of ['2024-01', '2099-12', '', 'house-prices']) {
      expect(catalogPin(unknown)).toEqual({
        requested: unknown,
        version: latest,
        latest,
        status: 'unknown',
      });
    }
  });
});

describe('resolvePricing', () => {
  it('prices a pinned estimate on its own catalog', () => {
    const pinned = resolvePricing('2026-09').pricing;
    expect(pinned.version).toBe('2026-09');
    expect(pinned.asOf).toBe(bundledCatalog('2026-09')!.asOf);
    expect(value(pinned, PACK)).toBe(200);
    expect(value(resolvePricing('2026-12').pricing, PACK)).toBe(250);
  });

  it('keeps ids that only a newer catalog has, so no price id can be missing', () => {
    // 2025-12 predates Commerce; the latest supplies those entries.
    expect(bundledCatalog('2025-12')!.entries.some((e) => e.id.startsWith('commerce.'))).toBe(false);
    const pinned = resolvePricing('2025-12').pricing;
    expect(pinned.version).toBe('2025-12');
    expect(pinned.entries.find((e) => e.id === 'commerce.ecomTier1')).toEqual(
      latestCatalog().entries.find((e) => e.id === 'commerce.ecomTier1'),
    );
    // ...while everything 2025-12 did price keeps its 2025-12 value.
    expect(value(pinned, 'license.device')).toBe(75);
    for (const id of latestCatalog().entries.map((e) => e.id)) {
      expect(pinned.entries.some((e) => e.id === id), id).toBe(true);
    }
  });

  it('prices an unknown version on the latest catalog', () => {
    const resolved = resolvePricing('2099-12');
    expect(resolved.pin.status).toBe('unknown');
    expect(resolved.pricing).toEqual(resolvePricing().pricing);
    expect(resolved.pricing.version).toBe(latestCatalog().version);
  });

  it('is what effectiveConfig and defaultConfig are built on', () => {
    expect(defaultConfig().pricing).toEqual(resolvePricing().pricing);
    expect(effectiveConfig(null, '2026-09').pricing).toEqual(resolvePricing('2026-09').pricing);
  });
});

describe('priceCustomizations', () => {
  it('finds nothing in an untouched copy of a bundled catalog', () => {
    for (const { version } of bundledCatalogs()) {
      expect(priceCustomizations(asOverride(version)), version).toEqual([]);
    }
  });

  it('keeps the edited entry and lets the rest follow the bundled catalogs', () => {
    // Exported under 2026-09, with one price changed.
    const override = withValue(asOverride('2026-09'), 'license.erpFull', 180);
    expect(priceCustomizations(override).map((e) => e.id)).toEqual(['license.erpFull']);

    // On 2026-12 the customization holds, and the pack — $200 in the override's own
    // copy of 2026-09 — follows the bundled catalog to $250 instead of being frozen.
    const onNew = resolvePricing('2026-12', override);
    expect(onNew.customizedIds).toEqual(['license.erpFull']);
    expect(value(onNew.pricing, 'license.erpFull')).toBe(180);
    expect(value(onNew.pricing, PACK)).toBe(250);
    expect(onNew.pricing.version).toBe('2026-12');

    // The same override over an estimate pinned to 2026-09.
    const onOld = resolvePricing('2026-09', override).pricing;
    expect(value(onOld, 'license.erpFull')).toBe(180);
    expect(value(onOld, PACK)).toBe(200);
  });

  it('counts a change to any field, not just the value', () => {
    const override = asOverride('2026-12');
    override.entries = override.entries.map((e) =>
      e.id === 'env.devVm' ? { ...e, notes: 'Our dev boxes run 24x7.' } : e,
    );
    expect(priceCustomizations(override).map((e) => e.id)).toEqual(['env.devVm']);
  });

  it('does not read a missing entry as a deletion', () => {
    const override = asOverride('2026-12');
    override.entries = override.entries.filter((e) => e.id !== 'env.devVm');
    expect(priceCustomizations(override)).toEqual([]);
    expect(value(resolvePricing('2026-12', override).pricing, 'env.devVm')).toBe(180);
  });

  it('takes every entry as written when the base version is not bundled', () => {
    const override = { ...asOverride('2026-09'), version: 'house-2026' };
    expect(priceCustomizations(override)).toHaveLength(override.entries.length);
    // So the house catalog's $200 pack wins over the bundled $250.
    const resolved = resolvePricing('2026-12', override).pricing;
    expect(value(resolved, PACK)).toBe(200);
    // The version shown stays a bundled one: it is what the estimate is pinned to.
    expect(resolved.version).toBe('2026-12');
  });

  it('keeps an entry the user added under a new id', () => {
    const added: PriceEntry = {
      id: 'isv.taxEngine',
      label: 'Tax engine subscription',
      value: 1200,
      currency: 'USD',
      unit: 'mo',
      sourceUrl: 'https://example.com/pricing',
      asOf: '2026-11-15',
    };
    const override = asOverride('2026-12');
    override.entries.push(added);
    expect(priceCustomizations(override)).toEqual([added]);
    expect(resolvePricing('2026-09', override).pricing.entries).toContainEqual(added);
  });

  it('does not mistake the newer ids shown beside an older catalog for edits', () => {
    // What Settings → Prices holds while an estimate pinned to 2025-12 is open: that
    // catalog topped up with the ids only newer ones have. Editing one price there
    // must yield one customization, not one per topped-up Commerce entry.
    const shown = resolvePricing('2025-12').pricing;
    expect(shown.entries.length).toBeGreaterThan(bundledCatalog('2025-12')!.entries.length);
    const applied = pricingCatalogSchema.parse(withValue(shown, 'env.devVm', 220)) as PricingCatalog;
    expect(priceCustomizations(applied).map((e) => e.id)).toEqual(['env.devVm']);
  });

  it('survives the export → import round trip at every pin', () => {
    // Export overrides writes the stored override; an unconfigured app writes its
    // whole effective config. Both must come back as the same effective prices.
    const edited = { pricing: withValue(asOverride('2026-09'), 'license.erpFull', 180) };
    const untouched = defaultConfig();
    for (const { version } of bundledCatalogs()) {
      for (const exported of [edited, untouched]) {
        const imported = configOverridesSchema.parse(JSON.parse(JSON.stringify(exported)));
        expect(effectiveConfig(imported as typeof exported, version).pricing, version).toEqual(
          effectiveConfig(exported, version).pricing,
        );
      }
      // Importing an untouched export customizes nothing.
      expect(effectiveConfig(untouched, version).pricing).toEqual(
        effectiveConfig(null, version).pricing,
      );
    }
  });
});

describe('priceChanges', () => {
  it('lists the prices that differ between two catalogs', () => {
    const changes = priceChanges(
      resolvePricing('2026-09').pricing,
      resolvePricing('2026-12').pricing,
    );
    expect(changes).toEqual([
      {
        id: PACK,
        label: priceEntry(resolvePricing('2026-12').pricing, PACK).label,
        from: { value: 200, unit: 'pack' },
        to: { value: 250, unit: 'pack' },
      },
    ]);
  });

  it('reports a unit change, and ignores ids only one side prices', () => {
    const changes = priceChanges(
      resolvePricing('2025-12').pricing,
      resolvePricing('2026-12').pricing,
    );
    expect(changes.find((c) => c.id === 'ado.pipelines')).toMatchObject({
      from: { value: 120, unit: 'mo' },
      to: { value: 40, unit: 'agent/mo' },
    });
    // Commerce is priced identically on both sides (2025-12 borrows it), so it is
    // not a difference.
    expect(changes.some((c) => c.id.startsWith('commerce.'))).toBe(false);
  });

  it('leaves out a price the user customized, which is the same on both', () => {
    const override = withValue(asOverride('2026-09'), PACK, 190);
    expect(
      priceChanges(
        resolvePricing('2026-09', override).pricing,
        resolvePricing('2026-12', override).pricing,
      ),
    ).toEqual([]);
  });
});

describe('a pricing override saved before newer price ids existed', () => {
  // The old crash: the override replaced the whole pricing section, so a catalog
  // exported before Commerce support had no commerce.* entries and the engine threw
  // "Unknown price id" as soon as a Commerce volume step was entered.
  const withCommerce = (pricingOverride: PricingCatalog) => {
    const config = effectiveConfig({ pricing: pricingOverride });
    const estimate = newEstimate(config);
    estimate.commerceSteps = [
      { fromMonth: 1, transactionsPerMonth: 20000, averageOrderValue: 80 },
    ];
    estimate.licenseSteps[0].counts.commerce = 10;
    return { config, estimate };
  };

  it.each([
    ['still named for its bundled catalog', asOverride('2025-12')],
    ['renamed, so nothing bundled matches it', { ...asOverride('2025-12'), version: 'house-2025' }],
  ])('computes a Commerce estimate without throwing (%s)', (_case, override) => {
    expect(override.entries.some((e) => e.id.startsWith('commerce.'))).toBe(false);
    const { config, estimate } = withCommerce(override);
    let result!: ReturnType<typeof computeEstimate>;
    expect(() => (result = computeEstimate(estimate, config))).not.toThrow();
    expect(result.lines.some((l) => l.id.startsWith('commerce.ecom.m'))).toBe(true);
    expect(result.lines.filter((l) => l.id.startsWith('commerce.')).every((l) => l.amount >= 0)).toBe(true);
  });

  it('still applies the prices that override did customize', () => {
    const override = withValue({ ...asOverride('2025-12'), version: 'house-2025' }, 'env.devVm', 333);
    const { config } = withCommerce(override);
    expect(value(config.pricing, 'env.devVm')).toBe(333);
  });
});
