import { describe, expect, it } from 'vitest';
import licenses from '../src/catalog/licenses.json';
import environments from '../src/catalog/environments.json';
import rules from '../src/catalog/rules.default.json';
import commerce from '../src/catalog/commerce.json';
import {
  commerceCatalogSchema,
  environmentTypeSchema,
  licenseCatalogSchema,
  pricingCatalogSchema,
  scheduleRuleSchema,
} from '../src/model/schemas';
import { bundledCatalogs, latestCatalog, resolvePricing } from '../src/model/catalogs';
import { z } from 'zod';
import { STORAGE_POOLS } from '../src/engine/types';
import type { PricingCatalog } from '../src/engine/types';

// Every published pricing catalog stays bundled (saved estimates are priced on the one
// they name), so every check below runs once per catalog. Nothing here names a version:
// a refresh adds a file and is covered without touching this suite.
const files = import.meta.glob<PricingCatalog>('../src/catalog/pricing.v*.json', {
  eager: true,
  import: 'default',
});
const catalogs = bundledCatalogs().map((c) => [c.version, c] as const);

describe('pricing catalogs', () => {
  it('bundles every catalog file, oldest first, under its own version', () => {
    expect(catalogs.length).toBe(Object.keys(files).length);
    expect(catalogs.length).toBeGreaterThanOrEqual(4);
    for (const [path, catalog] of Object.entries(files)) {
      // Version order is string order, which is only chronological for YYYY-MM.
      expect(catalog.version, path).toMatch(/^\d{4}-\d{2}$/);
      expect(path.endsWith(`/pricing.v${catalog.version}.json`), path).toBe(true);
    }
    const versions = catalogs.map(([v]) => v);
    expect(versions).toEqual([...new Set(versions)].sort());
    expect(latestCatalog().version).toBe(versions[versions.length - 1]);
  });

  it.each(catalogs)('%s is valid and every entry is cited', (_version, catalog) => {
    const parsed = pricingCatalogSchema.parse(catalog);
    // No key the schema does not know: zod would strip it silently, and a user's
    // override (which is schema-parsed) would then never compare equal to this entry.
    expect(parsed).toEqual(catalog);
    for (const e of parsed.entries) {
      expect(e.sourceUrl, `${e.id} needs sourceUrl`).toMatch(/^https:/);
      expect(e.asOf, `${e.id} needs asOf`).toBeTruthy();
      // asOf is the day the price was checked, so it cannot fall after the month the
      // catalog is named for; a price that starts later says so in effectiveFrom.
      // Held for the newest catalog only, i.e. for each refresh as it is written:
      // 2026-08 had Commerce entries dated 2026-09-01 added to it in place, and a
      // published catalog is never edited to tidy that up.
      if (catalog === latestCatalog()) {
        expect(e.asOf.slice(0, 7) <= parsed.version, `${e.id} asOf ${e.asOf} is after ${parsed.version}`).toBe(true);
      }
      if (e.effectiveFrom) {
        expect(e.effectiveFrom > e.asOf, `${e.id} effectiveFrom must follow asOf`).toBe(true);
      }
    }
  });

  // Checked against the pricing an estimate pinned to that catalog is computed with:
  // the catalog's own entries over the latest one's, which supplies ids (Commerce, for
  // the oldest) that did not exist when it was published.
  describe.each(catalogs)('an estimate pinned to %s', (version) => {
    const { pricing } = resolvePricing(version);
    const priceIds = new Set(pricing.entries.map((e) => e.id));

    it('is priced on that catalog', () => {
      expect(pricing.version).toBe(version);
      for (const e of bundledCatalogs().find((c) => c.version === version)!.entries) {
        expect(pricing.entries.find((p) => p.id === e.id), e.id).toEqual(e);
      }
    });

    it('resolves every license, storage and Copilot price ref', () => {
      const parsed = licenseCatalogSchema.parse(licenses);
      for (const t of parsed.types) {
        if (t.priceId) expect(priceIds.has(t.priceId), `price ${t.priceId}`).toBe(true);
      }
      for (const id of Object.values(parsed.overagePriceIds)) {
        expect(priceIds.has(id), `overage price ${id}`).toBe(true);
      }
      for (const g of parsed.billingPools ?? []) {
        if (g.priceId) expect(priceIds.has(g.priceId), `pool price ${g.priceId}`).toBe(true);
      }
      expect(priceIds.has(parsed.copilot.packPriceId)).toBe(true);
    });

    it('resolves every environment component price ref', () => {
      for (const env of z.array(environmentTypeSchema).parse(environments)) {
        for (const pid of env.componentPriceIds) {
          expect(priceIds.has(pid), `${env.id} component ${pid}`).toBe(true);
        }
      }
    });

    it('resolves every commerce price ref', () => {
      const parsed = commerceCatalogSchema.parse(commerce);
      for (const t of parsed.tiers) {
        expect(priceIds.has(t.priceId), `tier price ${t.priceId}`).toBe(true);
        expect(priceIds.has(t.overagePriceId), `overage price ${t.overagePriceId}`).toBe(true);
      }
      for (const s of parsed.scaleUnits) {
        expect(priceIds.has(s.priceId), `CSU price ${s.priceId}`).toBe(true);
      }
      expect(priceIds.has(parsed.ratingsReviewsPriceId)).toBe(true);
    });
  });
});

describe('catalog validation', () => {
  it('license catalog is valid', () => {
    licenseCatalogSchema.parse(licenses);
  });

  it('billing pools cover every storage pool exactly once', () => {
    const parsed = licenseCatalogSchema.parse(licenses);
    const groups = parsed.billingPools ?? [];
    expect(groups.length).toBeGreaterThan(0);
    const seen: string[] = [];
    // A pool listed twice would be billed twice; one listed nowhere is invisible.
    for (const g of groups) seen.push(...g.pools);
    expect(new Set(seen).size, 'a pool appears in two billing groups').toBe(seen.length);
    expect([...seen].sort()).toEqual([...STORAGE_POOLS].sort());
  });

  it('default rules are valid and reference known environments', () => {
    const parsed = z.array(scheduleRuleSchema).parse(rules);
    const envIds = new Set(environments.map((e) => e.id));
    for (const r of parsed) {
      expect(envIds.has(r.envTypeId), `rule ${r.id} env ${r.envTypeId}`).toBe(true);
    }
  });

  it('commerce catalog is valid and its tiers grow', () => {
    // The schema itself enforces band-array lengths, ascending AOV bounds, and
    // included transactions strictly decreasing across bands.
    const parsed = commerceCatalogSchema.parse(commerce);
    // Bigger tiers must include more transactions in every band, or tier
    // selection could never prefer them.
    for (let i = 1; i < parsed.tiers.length; i++) {
      for (let b = 0; b < parsed.bandUpperBoundsAOV.length + 1; b++) {
        expect(
          parsed.tiers[i].includedTransactionsPerMonth[b],
          `${parsed.tiers[i].id} band ${b + 1} should include more than ${parsed.tiers[i - 1].id}`,
        ).toBeGreaterThan(parsed.tiers[i - 1].includedTransactionsPerMonth[b]);
      }
    }
  });
});
