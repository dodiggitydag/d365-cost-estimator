import type {
  CostLine,
  EnvInstance,
  Estimate,
  EstimatorConfig,
  ScheduleMatrix,
  StorageBillingPool,
  StorageMonth,
  StoragePool,
} from './types';
import { STORAGE_POOLS, STORAGE_POOL_LABELS } from './types';
import { cents, money, priceEntry, stepAt } from './catalogUtil';
import { goLiveMonth } from './schedule';

/** License counts in effect for a given month (steps sorted by fromMonth). */
export function licenseCountsAt(
  estimate: Estimate,
  month: number,
): Record<string, number> {
  return stepAt(estimate.licenseSteps, month)?.counts ?? {};
}

/**
 * The tenant default for one pool in a month: the largest figure among the bases
 * whose licenses are present, and the base it came from. Microsoft grants one default
 * per tenant rather than one per product, so the defaults of Finance, Sales and Power
 * Apps do not add up; but Operations capacity and Dataverse capacity come from
 * different products, so each pool is settled on its own. On a tie the earliest base
 * wins, which keeps the pre-existing "first match" answer for the F&SCM bases.
 */
function tenantBaseAt(
  estimate: Estimate,
  config: EstimatorConfig,
  month: number,
  pool: StoragePool,
): { gb: number; baseId: string | undefined } {
  const counts = licenseCountsAt(estimate, month);
  let gb = 0;
  let baseId: string | undefined;
  for (const base of config.licenses.tenantBases) {
    if (!base.ifAnyOf.some((id) => (counts[id] ?? 0) > 0)) continue;
    const baseGB = base.gb[pool] ?? 0;
    if (baseGB > gb) {
      gb = baseGB;
      baseId = base.id;
    }
  }
  return { gb, baseId };
}

/** Included (entitled) GB for a pool in a month: tenant base + per-license accrual + addons. */
export function includedGB(
  estimate: Estimate,
  config: EstimatorConfig,
  month: number,
  pool: StoragePool,
): { total: number; parts: Record<string, number> } {
  const counts = licenseCountsAt(estimate, month);
  const parts: Record<string, number> = {};
  const base = tenantBaseAt(estimate, config, month, pool);
  const baseGB = base.gb;
  if (baseGB) parts[`tenant base (${base.baseId})`] = baseGB;
  let total = baseGB;
  for (const lt of config.licenses.types) {
    const count = counts[lt.id] ?? 0;
    const per = lt.accrualGB[pool] ?? 0;
    if (count > 0 && per > 0) {
      const gb = count * per;
      parts[`${lt.label}: ${count} × ${per} GB`] = gb;
      total += gb;
    }
  }
  if (estimate.customerInsightsAddon) {
    const addon = config.licenses.addons.find((a) => a.id === 'customerInsights');
    const gb = addon?.gb[pool] ?? 0;
    if (gb) {
      parts['Customer Insights addon'] = gb;
      total += gb;
    }
  }
  return { total, parts };
}

/** Storage demand of one environment instance in a month, per pool.
 *  User-set steps win from their first month on; otherwise the environment type's
 *  default. */
export function instanceStorageAt(
  inst: EnvInstance,
  config: EstimatorConfig,
  month: number,
  pool: StoragePool,
): number {
  // Months before the first step fall through to the type default: a step that
  // starts at month 20 says the demand changes then, not that the environment (and
  // every sandbox mirroring it) holds no data until then.
  const step = inst.storageSteps ? stepAt(inst.storageSteps, month) : undefined;
  if (step) return step.gb[pool] ?? 0;
  const envType = config.environments.find((e) => e.id === inst.typeId);
  return envType?.defaultStorageGB[pool] ?? 0;
}

/** First month an instance is scheduled on — where its growth clock starts. */
export function firstActiveMonth(
  schedule: ScheduleMatrix,
  instanceId: string,
): number {
  const idx = (schedule.cells[instanceId] ?? []).findIndex((c) => c.active);
  return idx < 0 ? 1 : idx + 1;
}

/**
 * Extra GB a production-like environment has accrued from data growth by `month`.
 * Prorated monthly from `startMonth` (the environment's first active month), so
 * 24 GB/year shows as +2 GB after one month and +24 GB after a year. Only
 * environment types flagged `prodGrowthApplies` grow.
 */
export function growthGB(
  estimate: Estimate,
  inst: EnvInstance,
  config: EstimatorConfig,
  month: number,
  pool: StoragePool,
  startMonth: number,
): number {
  const envType = config.environments.find((e) => e.id === inst.typeId);
  if (!envType?.prodGrowthApplies) return 0;
  const perYear = estimate.settings.prodGrowthGBPerYear?.[pool] ?? 0;
  if (perYear <= 0) return 0;
  return (Math.max(0, month - startMonth) / 12) * perYear;
}

/** One instance's demand in a month: its steps/default plus any growth accrual. */
function instanceDemandGB(
  estimate: Estimate,
  schedule: ScheduleMatrix,
  config: EstimatorConfig,
  inst: EnvInstance,
  month: number,
  pool: StoragePool,
): { base: number; growth: number } {
  const base = instanceStorageAt(inst, config, month, pool);
  const growth = growthGB(
    estimate,
    inst,
    config,
    month,
    pool,
    firstActiveMonth(schedule, inst.id),
  );
  return { base, growth };
}

/** Whether an instance mirrors Production storage after go-live: the instance's
 *  explicit flag wins, else its environment type's default. */
export function mirrorsProdStorage(inst: EnvInstance, config: EstimatorConfig): boolean {
  if (inst.mirrorProdStorage !== undefined) return inst.mirrorProdStorage;
  return config.environments.find((e) => e.id === inst.typeId)?.mirrorsProdByDefault ?? false;
}

/** The production-like instance a mirroring environment tracks: the first
 *  scheduled instance (other than itself) whose type has `prodGrowthApplies`. */
export function mirrorSourceFor(
  schedule: ScheduleMatrix,
  config: EstimatorConfig,
  inst: EnvInstance,
): EnvInstance | undefined {
  return schedule.instances.find(
    (other) =>
      other.id !== inst.id &&
      config.environments.find((e) => e.id === other.typeId)?.prodGrowthApplies &&
      (schedule.cells[other.id] ?? []).some((c) => c.active),
  );
}

/** Storage demand from all environments active in a month. */
export function neededGB(
  estimate: Estimate,
  schedule: ScheduleMatrix,
  config: EstimatorConfig,
  month: number,
  pool: StoragePool,
): { total: number; parts: Record<string, number> } {
  let total = 0;
  const parts: Record<string, number> = {};
  const firstGoLive = Math.min(...estimate.rollouts.map(goLiveMonth));
  for (const inst of schedule.instances) {
    if (!schedule.cells[inst.id][month - 1].active) continue;
    let { base, growth } = instanceDemandGB(estimate, schedule, config, inst, month, pool);
    let mirrored: EnvInstance | undefined;
    // A refreshed-from-PROD sandbox carries production-sized data after go-live.
    if (month > firstGoLive && mirrorsProdStorage(inst, config)) {
      const source = mirrorSourceFor(schedule, config, inst);
      if (source) {
        ({ base, growth } = instanceDemandGB(estimate, schedule, config, source, month, pool));
        mirrored = source;
      }
    }
    const gb = base + growth;
    if (gb > 0) {
      // Growth and mirroring are called out in the key so the explain drawer
      // shows where the figure came from.
      const detail =
        growth > 0 ? `${round1(base)} + ${round1(growth)} growth` : `${round1(base)}`;
      const key = mirrored
        ? `${inst.name} (mirrors ${mirrored.name}: ${detail})`
        : growth > 0
          ? `${inst.name} (${detail})`
          : inst.name;
      parts[key] = gb;
      total += gb;
    }
  }
  return { total, parts };
}

/**
 * The buckets storage is charged in. Falls back to one bucket per pool for
 * catalogs (and saved config overrides) written before the pools merged.
 */
export function billingGroups(config: EstimatorConfig): StorageBillingPool[] {
  const declared = config.licenses.billingPools;
  if (declared && declared.length > 0) return declared;
  return STORAGE_POOLS.map((pool) => ({
    id: pool,
    label: STORAGE_POOL_LABELS[pool],
    pools: [pool],
    priceId: config.licenses.overagePriceIds[pool],
  }));
}

export function computeStorage(
  estimate: Estimate,
  config: EstimatorConfig,
  schedule: ScheduleMatrix,
): { months: StorageMonth[]; lines: CostLine[] } {
  const months: StorageMonth[] = [];
  const lines: CostLine[] = [];
  const groups = billingGroups(config);

  for (let m = 1; m <= estimate.horizonMonths; m++) {
    for (const group of groups) {
      // Demand and entitlement are summed across the group BEFORE the overage is
      // taken, so spare capacity in one pool absorbs a shortfall in another.
      let neededTotal = 0;
      let includedTotal = 0;
      const parts: Record<string, number> = {};
      const subtotals: string[] = [];
      const merged = group.pools.length > 1;

      for (const pool of group.pools) {
        const needed = neededGB(estimate, schedule, config, m, pool);
        const included = includedGB(estimate, config, m, pool);
        neededTotal += needed.total;
        includedTotal += included.total;
        const short = STORAGE_POOL_LABELS[pool];
        if (merged) subtotals.push(`${round1(needed.total)} ${short}`);
        const nPrefix = merged ? `needed ${short}: ` : 'needed: ';
        const iPrefix = merged ? `included ${short}: ` : 'included: ';
        Object.assign(parts, prefixKeys(nPrefix, needed.parts));
        Object.assign(parts, prefixKeys(iPrefix, included.parts));
      }

      const overGB = Math.max(neededTotal - includedTotal, 0);
      let cost = 0;
      if (group.priceId && overGB > 0) {
        const price = priceEntry(config.pricing, group.priceId);
        cost = cents(overGB * price.value);
        const demand = merged
          ? `${round1(neededTotal)} GB needed (${subtotals.join(' + ')})`
          : `${round1(neededTotal)} GB needed`;
        lines.push({
          id: `storage.${group.id}.m${m}`,
          label: `${group.label} storage overage`,
          category: 'licensing-ms',
          month: m,
          amount: cost,
          trace: {
            priceRefs: [group.priceId],
            formula: `MAX(${demand} − ${round1(includedTotal)} GB included, 0) × ${money(price.value)}/GB = ${money(cost)}`,
            inputs: {
              'needed GB': round1(neededTotal),
              'included GB': round1(includedTotal),
              'overage GB': round1(overGB),
              ...parts,
            },
          },
        });
      }
      if (neededTotal > 0 || includedTotal > 0) {
        months.push({
          month: m,
          groupId: group.id,
          label: group.label,
          pools: group.pools,
          neededGB: neededTotal,
          includedGB: includedTotal,
          overageGB: overGB,
          overageCost: cost,
        });
      }
    }
  }
  return { months, lines };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function prefixKeys(
  prefix: string,
  obj: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj)) out[prefix + k] = round1(v);
  return out;
}
