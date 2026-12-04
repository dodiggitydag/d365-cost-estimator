import type { PriceEntry, PricingCatalog } from '../engine/types';

// Every published pricing catalog is bundled, not just the newest: a saved estimate
// names the catalog it was priced on (`meta.catalogVersion`) and has to keep producing
// the same total after a price refresh. The glob is what makes a refresh "add one
// file" — nothing in the code names a version.
const modules = import.meta.glob<PricingCatalog>('../catalog/pricing.v*.json', {
  eager: true,
  import: 'default',
});

// Versions are `YYYY-MM` (tests/catalog.test.ts enforces it), so plain string order
// is chronological order.
const BUNDLED: readonly PricingCatalog[] = Object.values(modules).sort((a, b) =>
  a.version < b.version ? -1 : a.version > b.version ? 1 : 0,
);

/** Every bundled catalog, oldest first. Shared objects: treat as read-only. */
export function bundledCatalogs(): readonly PricingCatalog[] {
  return BUNDLED;
}

/** The catalog new estimates are priced on. Shared object: treat as read-only. */
export function latestCatalog(): PricingCatalog {
  return BUNDLED[BUNDLED.length - 1];
}

export function bundledCatalog(version: string): PricingCatalog | undefined {
  return BUNDLED.find((c) => c.version === version);
}

export interface CatalogPin {
  /** What the estimate asked for (`meta.catalogVersion`). */
  requested: string;
  /** The bundled catalog it is actually priced on. */
  version: string;
  /** The newest bundled catalog. */
  latest: string;
  /**
   * `older`: priced on the bundled catalog it was saved with, and a newer one exists.
   * `unknown`: the named catalog is not in this build (hand-written, or saved by a
   * newer build than this one), so the latest stands in for it.
   */
  status: 'latest' | 'older' | 'unknown';
}

/** Which bundled catalog an estimate pinned to `requested` is priced on. */
export function catalogPin(requested?: string | null): CatalogPin {
  const latest = latestCatalog().version;
  if (requested == null || requested === latest) {
    return { requested: latest, version: latest, latest, status: 'latest' };
  }
  return bundledCatalog(requested)
    ? { requested, version: requested, latest, status: 'older' }
    : { requested, version: latest, latest, status: 'unknown' };
}

/** Same entry field for field; key order and absent-vs-undefined do not count. */
function sameEntry(a: PriceEntry, b: PriceEntry): boolean {
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (ra[key] !== rb[key]) return false;
  }
  return true;
}

/**
 * The entries of a user's pricing override that are the user's own.
 *
 * An override is saved, exported and imported as a complete catalog, so most of it is
 * an untouched copy of whatever was bundled when it was written. Applying that copy
 * wholesale froze every price at the old catalog and, once new price ids appeared,
 * left the engine looking up ids the override had never heard of. So only the
 * entries that differ from the catalog the override was built from — named by its own
 * `version` — are kept; everything else keeps following the bundled catalogs.
 *
 * An id the named catalog does not carry is the user's addition, unless it is a
 * verbatim copy of another bundled catalog's entry: that is the Settings editor
 * showing an older catalog topped up with the ids only a newer one has, and treating
 * those as edits would turn one changed price into a dozen frozen ones.
 *
 * When the named catalog is not bundled there is nothing to compare against, so the
 * whole override is taken as written.
 */
export function priceCustomizations(override: PricingCatalog): PriceEntry[] {
  const base = bundledCatalog(override.version);
  if (!base) return override.entries;
  const baseById = new Map(base.entries.map((e) => [e.id, e]));
  return override.entries.filter((entry) => {
    const bundled = baseById.get(entry.id);
    if (bundled) return !sameEntry(entry, bundled);
    return !BUNDLED.some((c) => c.entries.some((e) => e.id === entry.id && sameEntry(e, entry)));
  });
}

export interface ResolvedPricing {
  pricing: PricingCatalog;
  pin: CatalogPin;
  /** Ids whose entry comes from the user's override rather than a bundled catalog. */
  customizedIds: string[];
}

/**
 * The prices an estimate is computed with, built in layers by entry id:
 *
 * 1. the latest catalog — so every id the engine and the other catalogs reference
 *    exists, whichever catalog is pinned;
 * 2. the pinned catalog's entries, when it is bundled and older, along with its
 *    `version`/`asOf` — the prices the estimate was saved with;
 * 3. the user's customizations (see `priceCustomizations`).
 *
 * Returns a fresh object every call; callers may mutate it.
 */
export function resolvePricing(
  pinnedVersion?: string | null,
  override?: PricingCatalog,
): ResolvedPricing {
  const pin = catalogPin(pinnedVersion);
  const latest = latestCatalog();
  const base = bundledCatalog(pin.version) ?? latest;
  const byId = new Map<string, PriceEntry>();
  for (const e of latest.entries) byId.set(e.id, e);
  if (base !== latest) for (const e of base.entries) byId.set(e.id, e);
  const customizations = override ? priceCustomizations(override) : [];
  for (const e of customizations) byId.set(e.id, e);
  return {
    pricing: structuredClone({ ...base, entries: [...byId.values()] }),
    pin,
    customizedIds: customizations.map((e) => e.id),
  };
}

export interface PriceChange {
  id: string;
  label: string;
  from: Pick<PriceEntry, 'value' | 'unit'>;
  to: Pick<PriceEntry, 'value' | 'unit'>;
}

/**
 * Prices that differ between two resolved pricings, in `to`'s order. Compares value
 * and unit only (a re-dated citation is not a price change) and only ids both sides
 * carry: an id on one side alone cannot move a total that is computed on either.
 */
export function priceChanges(from: PricingCatalog, to: PricingCatalog): PriceChange[] {
  const fromById = new Map(from.entries.map((e) => [e.id, e]));
  const changes: PriceChange[] = [];
  for (const next of to.entries) {
    const prev = fromById.get(next.id);
    if (!prev || (prev.value === next.value && prev.unit === next.unit)) continue;
    changes.push({
      id: next.id,
      label: next.label,
      from: { value: prev.value, unit: prev.unit },
      to: { value: next.value, unit: next.unit },
    });
  }
  return changes;
}
