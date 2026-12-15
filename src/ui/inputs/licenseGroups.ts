import type {
  LicenseCostMode,
  LicenseStep,
  LicenseType,
  PriceEntry,
} from '../../engine/types';

export interface LicenseGroup {
  /** Heading; null for the types that name no group, which are listed first. */
  name: string | null;
  types: LicenseType[];
}

/**
 * The license types the Licenses panel lists, under their group headings.
 *
 * Groups come in the order their first type appears in the catalog, and types keep
 * the catalog's order inside a group. A catalog with no groups at all (an override
 * saved before grouping existed) therefore lists exactly as it always did.
 *
 * A `legacy` type is a combined row superseded by per-app rows. It is listed only
 * when a step of this estimate counts it, so an old estimate still shows what it is
 * paying for and a new one is not offered two rows for the same license.
 */
export function licenseGroups(types: LicenseType[], steps: LicenseStep[]): LicenseGroup[] {
  const counted = (id: string) => steps.some((step) => (step.counts[id] ?? 0) > 0);
  const groups: LicenseGroup[] = [];
  for (const type of types) {
    const name = type.group ?? null;
    let group = groups.find((g) => g.name === name);
    if (!group) {
      // A hidden legacy type still places its group, so headings do not reorder
      // between an estimate that counts it and one that does not.
      group = { name, types: [] };
      // Ungrouped types go above every heading, wherever they sit in the catalog.
      if (name === null) groups.unshift(group);
      else groups.push(group);
    }
    if (type.legacy && !counted(type.id)) continue;
    group.types.push(type);
  }
  return groups.filter((g) => g.types.length > 0);
}

/** Licenses counted in a group for one step. */
export function groupCount(group: LicenseGroup, step: LicenseStep): number {
  return group.types.reduce((sum, type) => sum + (step.counts[type.id] ?? 0), 0);
}

/** `$105/user`, `$160/device`, `$1,700/tenant`: the list price beside a count box. */
export function listPriceHint(price: PriceEntry | undefined): string {
  if (!price) return '';
  const per = price.unit === 'device/mo' ? 'device' : price.unit === 'mo' ? 'tenant' : 'user';
  const amount = price.value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(price.value) ? 0 : 2,
  });
  return `${amount}/${per}`;
}

/** One line of a group: a count box, or a pick between alternative tenant licenses. */
export type LicenseRow =
  | { kind: 'count'; type: LicenseType }
  | { kind: 'choice'; name: string; types: LicenseType[] };

/**
 * A group's types as rows. Types that share a `choice` collapse into one row, placed
 * where the first of them sits, so one license does not show as several boxes.
 */
export function licenseRows(group: LicenseGroup): LicenseRow[] {
  const rows: LicenseRow[] = [];
  for (const type of group.types) {
    if (!type.choice) {
      rows.push({ kind: 'count', type });
      continue;
    }
    const row = rows.find((r) => r.kind === 'choice' && r.name === type.choice);
    if (row && row.kind === 'choice') row.types.push(type);
    else rows.push({ kind: 'choice', name: type.choice, types: [type] });
  }
  return rows;
}

/** The alternative a step counts, or '' when it counts none of them. */
export function chosenIn(types: LicenseType[], step: LicenseStep): string {
  return types.find((t) => (step.counts[t.id] ?? 0) > 0)?.id ?? '';
}

/** `counts` with one alternative licensed (count 1) and the rest at zero; '' clears all. */
export function withChoice(
  counts: Record<string, number>,
  types: LicenseType[],
  chosenId: string,
): Record<string, number> {
  const next = { ...counts };
  for (const t of types) next[t.id] = t.id === chosenId ? 1 : 0;
  return next;
}

export interface StepSummary {
  /** Licenses counted in the step, across every type in the catalog. */
  licenses: number;
  /** What the step costs a month: its negotiated total, or counts at list price. */
  monthly: number;
  negotiated: boolean;
}

/** The headline of one license step: how many licenses, and what they cost a month. */
export function stepSummary(
  step: LicenseStep,
  mode: LicenseCostMode,
  types: LicenseType[],
  prices: PriceEntry[],
): StepSummary {
  let licenses = 0;
  let list = 0;
  for (const type of types) {
    const count = step.counts[type.id] ?? 0;
    licenses += count;
    list += count * (prices.find((e) => e.id === type.priceId)?.value ?? 0);
  }
  return mode.kind === 'lumpSum'
    ? { licenses, monthly: mode.monthlyTotal, negotiated: true }
    : { licenses, monthly: list, negotiated: false };
}
