import type { EstimatorConfig } from '../engine/types';
import { effectiveConfig, type ConfigOverrides } from './config';

export interface ConfigCheckOptions {
  /**
   * Report only the references the engine throws on (price ids). Used at startup,
   * where the question is "can this saved config run at all", not "is it tidy".
   */
  blockingOnly?: boolean;
}

/**
 * Cross-references a config's sections make to each other, checked as a whole.
 *
 * Each section's schema only looks at that section, so a license type can name a
 * price that does not exist and still be "valid". The engine then throws on the
 * lookup — and because the override is already saved by that point, it threw again
 * on every reload and the page never mounted. Returns one plain-language sentence
 * per dangling reference; an empty list means every reference resolves.
 *
 * Pure: no storage, no DOM. Checked before an override is saved and again at
 * startup (see `src/ui/store.ts`).
 */
export function configProblems(
  config: EstimatorConfig,
  { blockingOnly = false }: ConfigCheckOptions = {},
): string[] {
  const problems: string[] = [];
  const priceIds = new Set(config.pricing.entries.map((e) => e.id));
  const needsPrice = (what: string, id: string | undefined) => {
    if (id === undefined || priceIds.has(id)) return;
    problems.push(`${what} uses price id “${id}”, which is not in Prices.`);
  };

  const { licenses, commerce } = config;
  for (const type of licenses.types) {
    needsPrice(`License type “${type.id}”`, type.priceId);
  }
  const billingPools = licenses.billingPools ?? [];
  for (const pool of billingPools) {
    needsPrice(`Storage billing pool “${pool.id}”`, pool.priceId);
  }
  // Only read when no billing pools are declared (see `billingGroups`); checking
  // them otherwise would reject a config over ids nothing looks up.
  if (billingPools.length === 0) {
    for (const [pool, id] of Object.entries(licenses.overagePriceIds)) {
      needsPrice(`Storage overage for pool “${pool}”`, id);
    }
  }
  needsPrice('The Copilot Studio pack (licenses → copilot.packPriceId)', licenses.copilot.packPriceId);

  for (const env of config.environments) {
    for (const id of env.componentPriceIds) {
      needsPrice(`Environment type “${env.id}”`, id);
    }
  }

  for (const tier of commerce.tiers) {
    needsPrice(`Commerce tier “${tier.id}”`, tier.priceId);
    needsPrice(`Commerce tier “${tier.id}” (overage)`, tier.overagePriceId);
  }
  for (const unit of commerce.scaleUnits) {
    needsPrice(`Commerce Scale Unit “${unit.id}”`, unit.priceId);
  }
  needsPrice('Commerce Ratings & Reviews (ratingsReviewsPriceId)', commerce.ratingsReviewsPriceId);

  // A rule for an environment type that does not exist is a mistake worth refusing
  // when it is being applied, but the engine only ignores such a rule. It is not a
  // reason to set aside customizations that were already saved and working.
  if (blockingOnly) return problems;

  const envTypeIds = new Set(config.environments.map((e) => e.id));
  for (const rule of config.rules) {
    if (envTypeIds.has(rule.envTypeId)) continue;
    problems.push(
      `Scheduling rule “${rule.id}” is for environment type “${rule.envTypeId}”, which is not in the Environment plan.`,
    );
  }

  return problems;
}

/**
 * `configProblems` for a set of overrides, on the config they produce for an
 * estimate pinned to `pinnedVersion`. No overrides means the bundled defaults,
 * which the catalog tests keep clean, so there is nothing to check.
 */
export function overridesProblems(
  overrides: ConfigOverrides | null,
  pinnedVersion?: string | null,
  options: ConfigCheckOptions = {},
): string[] {
  return overrides ? configProblems(effectiveConfig(overrides, pinnedVersion), options) : [];
}
