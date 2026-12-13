import type { LicenseStep, LicenseType, PriceEntry } from '../../engine/types';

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
