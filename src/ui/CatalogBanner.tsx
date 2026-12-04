import { useMemo } from 'react';
import { useStore } from './store';
import { computeEstimate, linesTotal, money } from '../engine';
import { catalogPin, priceChanges, priceCustomizations } from '../model/catalogs';
import { effectiveConfig } from '../model/config';
import { priceFreshness } from '../model/freshness';
import { isoDateStamp } from '../model/persistence';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * The disclaimer, with how current the prices really are. The catalog's own date
 * says when it was last refreshed, not when each number was last checked, so the
 * banner counts the entries instead of quoting that date as if it covered them all.
 */
export function PriceBanner() {
  const pricing = useStore((s) => s.config.pricing);
  const overridePricing = useStore((s) => s.overrides?.pricing);
  const { count, stale, oldestAsOf, future } = useMemo(
    () => priceFreshness(pricing, isoDateStamp()),
    [pricing],
  );
  const customized = useMemo(
    () => (overridePricing ? priceCustomizations(overridePricing).length : 0),
    [overridePricing],
  );

  return (
    <div className="banner">
      Budgetary estimate only — USD list prices from catalog {pricing.version} (Microsoft
      Licensing Guides, refreshed {pricing.asOf}).{' '}
      <span className="price-freshness">
        {stale.length === 0
          ? `All ${count} prices were verified within the last 12 months`
          : `${count - stale.length} of ${count} prices were verified within the last 12 months; ` +
            `${stale.length} ${plural(stale.length, 'was', 'were')} last verified more than 12 months ago`}
        {oldestAsOf && ` (oldest check ${oldestAsOf})`}
        {future.length > 0 &&
          `; ${future.length} ${plural(future.length, 'is an announced price', 'are announced prices')} not yet in effect`}
        {customized > 0 &&
          `; ${customized} ${plural(customized, 'is', 'are')} customized in Settings`}
        .
      </span>{' '}
      Actual pricing varies by agreement.
      {stale.length + future.length > 0 && (
        <details className="banner-details">
          <summary title="List the prices last verified more than 12 months ago and the announced prices not yet in effect">
            Which prices?
          </summary>
          <ul>
            {stale.map((e) => (
              <li key={e.id}>
                {e.label}: {money(e.value)} per {e.unit}, last verified {e.asOf}
              </li>
            ))}
            {future.map(({ entry, effectiveFrom }) => (
              <li key={`future-${entry.id}`}>
                {entry.label}: {money(entry.value)} per {entry.unit}, announced — takes
                effect {effectiveFrom}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Says which catalog a reopened estimate is priced on when that is not the newest
 * one. Without it a price refresh would either move a saved total silently or, now
 * that estimates stay on their catalog, leave the user unaware newer prices exist.
 */
export function CatalogPinBanner() {
  const estimate = useStore((s) => s.estimate);
  const overrides = useStore((s) => s.overrides);
  const config = useStore((s) => s.config);
  const result = useStore((s) => s.result);
  const update = useStore((s) => s.update);

  const pin = catalogPin(estimate.meta.catalogVersion);
  const isOlder = pin.status === 'older';
  // What Reprice would do, computed up front so the choice is made on the numbers.
  const onLatest = useMemo(() => {
    if (!isOlder) return null;
    const latestConfig = effectiveConfig(overrides, pin.latest);
    return {
      total: linesTotal(computeEstimate(estimate, latestConfig).lines),
      changes: priceChanges(config.pricing, latestConfig.pricing),
    };
  }, [isOlder, pin.latest, estimate, overrides, config]);

  if (pin.status === 'latest') return null;

  const useLatest = () =>
    update((e) => ({ ...e, meta: { ...e.meta, catalogVersion: pin.latest } }));

  if (!onLatest) {
    return (
      <div className="banner pin" role="status">
        This estimate names price catalog “{pin.requested}”, which this build does not
        carry, so it is priced on the newest bundled catalog, {pin.latest}.
        <button
          className="small"
          title={`Record ${pin.latest} as this estimate's price catalog and dismiss this notice. The total does not change: it is already computed on ${pin.latest}.`}
          onClick={useLatest}
        >
          Use {pin.latest}
        </button>
      </div>
    );
  }

  const total = linesTotal(result.lines);
  const diff = Math.round((onLatest.total - total) * 100) / 100;
  const { changes } = onLatest;
  return (
    <div className="banner pin" role="status">
      This estimate is priced on catalog {pin.version}, the one it was saved with. A
      newer catalog, {pin.latest}, is bundled. Total on {pin.version}:{' '}
      <strong>{money(total)}</strong> · on {pin.latest}:{' '}
      <strong>{money(onLatest.total)}</strong> (
      {diff === 0 ? 'no difference' : `${diff > 0 ? '+' : ''}${money(diff)}`}).
      <button
        className="small"
        title={`Switch this estimate to the ${pin.latest} prices. The total becomes ${money(onLatest.total)}; your inputs are not changed.`}
        onClick={useLatest}
      >
        Reprice to {pin.latest}
      </button>
      {changes.length > 0 && (
        <details className="banner-details">
          <summary title={`List the prices that differ between catalog ${pin.version} and ${pin.latest}`}>
            {changes.length} {plural(changes.length, 'price differs', 'prices differ')}
          </summary>
          <ul>
            {changes.map((c) => (
              <li key={c.id}>
                {c.label}: {money(c.from.value)} per {c.from.unit} → {money(c.to.value)} per{' '}
                {c.to.unit}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
