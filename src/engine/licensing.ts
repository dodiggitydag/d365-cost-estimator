import type {
  CostLine,
  Estimate,
  EstimatorConfig,
  LicenseCostMode,
  LicenseStep,
  PriceUnit,
} from './types';
import { cents, money, priceEntry, stepAt } from './catalogUtil';
import { licenseCountsAt } from './storage';

/**
 * How a license step is priced: its own `costMode`, else the estimate-level
 * `licenseCostMode` (the only mode files had before steps carried their own).
 */
export function stepCostMode(estimate: Estimate, step: LicenseStep): LicenseCostMode {
  return step.costMode ?? estimate.licenseCostMode;
}

function stepBills(step: LicenseStep): boolean {
  if (Object.values(step.counts).some((n) => n > 0)) return true;
  // Only a lump sum the step carries itself counts — an inherited estimate-level total
  // must not turn the "zero-count step at month 1, buy later" pattern into billing.
  return step.costMode?.kind === 'lumpSum' && step.costMode.monthlyTotal > 0;
}

/**
 * What a license count is a count of, read from the unit its price is quoted in.
 * Most licenses are per user; a device license counts devices and a per-tenant one
 * (Customer Insights) counts tenant licenses. Anything else is priced as users, which
 * is what every license row said before units were read.
 */
function countedAs(unit: PriceUnit): { noun: string; per: string } {
  if (unit === 'device/mo') return { noun: 'devices', per: 'device/mo' };
  if (unit === 'mo') return { noun: 'tenant licenses', per: 'tenant/mo' };
  return { noun: 'users', per: 'user/mo' };
}

/**
 * First month user subscriptions are paid: the earliest license step that has
 * users in it. The steps are the single source of truth — there is no separate
 * "subscriptions start" input, so a client who buys licenses at UAT is modelled
 * with a zero-count step at month 1 and the real counts at the buying month.
 * Falls back to the earliest step when every count is zero (e.g. a negotiated
 * lump sum entered before the user mix is known).
 */
export function subscriptionStartMonth(estimate: Estimate): number {
  const steps = [...estimate.licenseSteps].sort((a, b) => a.fromMonth - b.fromMonth);
  // A step with users — or a negotiated total with no counts yet — starts billing.
  const withUsers = steps.find(stepBills);
  return Math.max(1, (withUsers ?? steps[0])?.fromMonth ?? 1);
}

/**
 * User subscription (CAL) cost per month, from the first month licenses exist
 * (see subscriptionStartMonth) to the horizon.
 * Two modes, chosen per license step (a negotiated total that ramps by year or
 * wave is one lumpSum step per ramp; steps without their own mode use the
 * estimate-level default):
 *  - lumpSum: one negotiated monthly number ("just give me the number").
 *  - listPrices: Σ count × list price per license type, priced from the catalog.
 */
export function computeLicensing(
  estimate: Estimate,
  config: EstimatorConfig,
): CostLine[] {
  const lines: CostLine[] = [];
  const start = subscriptionStartMonth(estimate);

  for (let m = start; m <= estimate.horizonMonths; m++) {
    const step = stepAt(estimate.licenseSteps, m);
    const mode = step ? stepCostMode(estimate, step) : estimate.licenseCostMode;
    if (mode.kind === 'lumpSum') {
      const amount = cents(mode.monthlyTotal);
      if (amount === 0) continue;
      lines.push({
        id: `cals.m${m}`,
        label: 'D365 user subscriptions (negotiated total)',
        category: 'licensing-ms',
        month: m,
        amount,
        trace: {
          priceRefs: [],
          formula: `Negotiated monthly total for all user subscriptions = ${money(amount)}`,
          inputs: { 'monthly total': amount },
        },
      });
    } else {
      const counts = licenseCountsAt(estimate, m);
      for (const lt of config.licenses.types) {
        const count = counts[lt.id] ?? 0;
        if (count === 0 || !lt.priceId) continue;
        const price = priceEntry(config.pricing, lt.priceId);
        const amount = cents(count * price.value);
        const { noun, per } = countedAs(price.unit);
        lines.push({
          id: `cals.${lt.id}.m${m}`,
          label: `${lt.label} subscriptions`,
          category: 'licensing-ms',
          month: m,
          amount,
          trace: {
            priceRefs: [lt.priceId],
            formula: `${count} ${noun} × ${money(price.value)}/${per} = ${money(amount)}`,
            inputs: { [noun]: count, 'list price': price.value },
          },
        });
      }
    }
  }
  return lines;
}
