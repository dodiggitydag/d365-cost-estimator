import type { PriceEntry, PricingCatalog } from '../engine/types';

export interface PriceFreshness {
  /** Number of prices in the catalog. */
  count: number;
  /** Last verified more than `staleAfterMonths` before today, oldest first. */
  stale: PriceEntry[];
  /** Earliest verification date in the catalog; null when it has no entries. */
  oldestAsOf: string | null;
  /** Announced prices not yet in effect today, soonest first. */
  future: { entry: PriceEntry; effectiveFrom: string }[];
}

/** `isoDate` moved back by whole months, clamped to the target month's last day. */
function monthsBefore(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const index = y * 12 + (m - 1) - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(Math.min(d, lastDay))}`;
}

/**
 * How current a catalog's prices are on `today` (ISO date).
 *
 * A catalog has one headline date but its entries are checked on different days: a
 * refresh re-dates only what it re-confirmed, so "prices as of <catalog date>" can
 * sit above numbers nobody has looked at in two years. This is what the banner
 * states instead.
 *
 * `effectiveFrom` marks an announced price. An `asOf` later than today is read the
 * same way: nothing can have been checked in the future, so it is an override
 * written while the catalog still used `asOf` as the effective date.
 */
export function priceFreshness(
  pricing: PricingCatalog,
  today: string,
  staleAfterMonths = 12,
): PriceFreshness {
  const cutoff = monthsBefore(today, staleAfterMonths);
  const stale: PriceEntry[] = [];
  const future: PriceFreshness['future'] = [];
  let oldestAsOf: string | null = null;
  for (const entry of pricing.entries) {
    if (oldestAsOf === null || entry.asOf < oldestAsOf) oldestAsOf = entry.asOf;
    if (entry.asOf < cutoff) stale.push(entry);
    const effectiveFrom = entry.effectiveFrom ?? entry.asOf;
    if (effectiveFrom > today) future.push({ entry, effectiveFrom });
  }
  stale.sort((a, b) => (a.asOf < b.asOf ? -1 : a.asOf > b.asOf ? 1 : 0));
  future.sort((a, b) =>
    a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0,
  );
  return { count: pricing.entries.length, stale, oldestAsOf, future };
}
