import licensesJson from '../catalog/licenses.json';
import environmentsJson from '../catalog/environments.json';
import rulesJson from '../catalog/rules.default.json';
import commerceJson from '../catalog/commerce.json';
import type {
  CommerceCatalog,
  EnvironmentType,
  EstimatorConfig,
  LicenseCatalog,
  PricingCatalog,
  ScheduleRule,
  StarterItem,
} from '../engine/types';
import { resolvePricing } from './catalogs';

/**
 * Bundled defaults on the latest pricing catalog (inlined into the single-file
 * build — no runtime fetch).
 */
export function defaultConfig(): EstimatorConfig {
  return effectiveConfig(null);
}

/**
 * Partial config overrides a downloader can apply without rebuilding:
 * edited in the Settings UI or imported from a config-overrides.json file.
 *
 * Every section except `pricing` replaces the default section wholesale (simple
 * and predictable; exports always contain complete sections). `pricing` is also a
 * complete catalog on disk, but it is applied per entry: only the entries that
 * differ from the bundled catalog it was built from are the user's (see
 * `priceCustomizations`), so the rest keep following price refreshes.
 *
 * Sections are validated one at a time by their schemas, so a section can pass and
 * still point at something another section no longer has (a license type's price
 * id, a rule's environment type). `configProblems` in `configCheck.ts` checks the
 * assembled config for that before overrides are saved or used.
 */
export interface ConfigOverrides {
  pricing?: PricingCatalog;
  licenses?: LicenseCatalog;
  environments?: EnvironmentType[];
  rules?: ScheduleRule[];
  commerce?: CommerceCatalog;
  starterItems?: StarterItem[];
}

/**
 * The config an estimate is computed with. `pinnedVersion` is the estimate's
 * `meta.catalogVersion`: an estimate stays on the bundled catalog it was saved with
 * until the user reprices it. Omit it for the latest catalog (a new estimate).
 */
export function effectiveConfig(
  overrides: ConfigOverrides | null,
  pinnedVersion?: string | null,
): EstimatorConfig {
  return {
    pricing: resolvePricing(pinnedVersion, overrides?.pricing).pricing,
    licenses: overrides?.licenses ?? (structuredClone(licensesJson) as LicenseCatalog),
    environments:
      overrides?.environments ?? (structuredClone(environmentsJson) as EnvironmentType[]),
    rules: overrides?.rules ?? (structuredClone(rulesJson) as ScheduleRule[]),
    // Overrides saved before Commerce support existed lack this section; fall back.
    commerce: overrides?.commerce ?? (structuredClone(commerceJson) as CommerceCatalog),
    // None are bundled: these are an organization's own rows, added in Settings.
    starterItems: structuredClone(overrides?.starterItems ?? []),
  };
}
