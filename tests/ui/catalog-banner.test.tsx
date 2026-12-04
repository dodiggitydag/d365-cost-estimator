// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeEstimate, linesTotal, money, priceEntry } from '../../src/engine';
import { latestCatalog, priceChanges, resolvePricing } from '../../src/model/catalogs';
import { effectiveConfig } from '../../src/model/config';
import { priceFreshness } from '../../src/model/freshness';
import { isoDateStamp, loadSavedOverrides, parseEstimateJson } from '../../src/model/persistence';

// The pinned-catalog behaviour end to end, in the mounted app: an estimate saved on an
// older catalog opens on that catalog, the banner says so with both totals, and Reprice
// moves it. Mounting follows tests/ui/app-smoke.test.tsx.

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
const CHART_SIZE = { clientWidth: 900, clientHeight: 320 } as const;

// A frozen export pinned to 2026-09, with Copilot credits: the capacity pack is the
// one price 2026-12 changed, so its total moves on a reprice. Read, never written.
const fixtureText = readFileSync(
  join(__dirname, '..', 'compat', 'fixtures', '2026-09-step-cost-mode.estimate.json'),
  'utf-8',
);
const LATEST = latestCatalog().version;
const PACK = 'copilotstudio.pack';

let App: typeof import('../../src/ui/App').App;
let useStore: typeof import('../../src/ui/store').useStore;

const consoleError = vi.spyOn(console, 'error');

beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('confirm', () => true);
  for (const [prop, value] of Object.entries(CHART_SIZE)) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
  // src/ui/store.ts reads localStorage at import time: seed the autosave slot first, so
  // the store starts the way a browser does that last had this estimate open.
  window.localStorage.clear();
  window.localStorage.setItem('d365-estimator.estimate', fixtureText);
  ({ App } = await import('../../src/ui/App'));
  ({ useStore } = await import('../../src/ui/store'));
});

afterEach(() => {
  cleanup();
  useStore.getState().setExplain(null);
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const prop of Object.keys(CHART_SIZE)) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
  consoleError.mockRestore();
});

const pinBanner = (container: HTMLElement) =>
  container.querySelector('.banner.pin') as HTMLElement | null;
const storeTotal = () => linesTotal(useStore.getState().result.lines);
const setPinned = (catalogVersion: string) =>
  useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, catalogVersion } }));

describe('pinned catalog banner (jsdom)', () => {
  it('opens an autosaved estimate on the catalog it was saved with, and says so', () => {
    const { estimate, config, result } = useStore.getState();
    expect(estimate.meta.catalogVersion).toBe('2026-09');
    expect(config.pricing.version).toBe('2026-09');
    expect(priceEntry(config.pricing, PACK).value).toBe(200);
    // Priced exactly as the pinned config prices it, not as the latest would.
    const pinnedTotal = linesTotal(computeEstimate(estimate, effectiveConfig(null, '2026-09')).lines);
    const latestTotal = linesTotal(computeEstimate(estimate, effectiveConfig(null)).lines);
    expect(linesTotal(result.lines)).toBe(pinnedTotal);
    expect(latestTotal).not.toBe(pinnedTotal);

    const { container } = render(<App />);
    const banner = pinBanner(container)!;
    expect(banner).not.toBeNull();
    const text = banner.textContent ?? '';
    expect(text).toContain('priced on catalog 2026-09');
    expect(text).toContain(`A newer catalog, ${LATEST}, is bundled`);
    expect(text).toContain(`Total on 2026-09: ${money(pinnedTotal)}`);
    expect(text).toContain(`on ${LATEST}: ${money(latestTotal)}`);
    expect(text).toContain(`(+${money(latestTotal - pinnedTotal)})`);

    // The expandable list: every price that differs, old and new.
    const changes = priceChanges(resolvePricing('2026-09').pricing, resolvePricing().pricing);
    expect(changes.some((c) => c.id === PACK)).toBe(true);
    const details = banner.querySelector('details') as HTMLElement;
    expect(details.querySelector('summary')?.textContent).toContain(`${changes.length} price`);
    const rows = [...details.querySelectorAll('li')].map((li) => li.textContent);
    expect(rows).toEqual(
      changes.map(
        (c) =>
          `${c.label}: ${money(c.from.value)} per ${c.from.unit} → ${money(c.to.value)} per ${c.to.unit}`,
      ),
    );
    expect(rows.find((r) => r?.includes('Copilot Studio capacity pack'))).toContain('$200.00 per pack → ');

    // The standing disclaimer names the same catalog.
    expect(container.querySelector('.banner:not(.pin):not(.info)')?.textContent).toContain(
      'catalog 2026-09',
    );
    // Every control carries a tooltip.
    for (const el of banner.querySelectorAll('button, summary')) {
      expect(el.getAttribute('title'), el.textContent ?? '').toBeTruthy();
    }
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('keeps the config object across ordinary edits and rebuilds it on Reprice', () => {
    const { container } = render(<App />);
    const before = useStore.getState().config;
    const pinnedTotal = storeTotal();

    // Settings editors subscribe to config: a keystroke elsewhere must not replace it.
    useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Renamed' } }));
    expect(useStore.getState().config).toBe(before);

    const promised = linesTotal(
      computeEstimate(useStore.getState().estimate, effectiveConfig(null)).lines,
    );
    fireEvent.click(within(pinBanner(container)!).getByRole('button', { name: `Reprice to ${LATEST}` }));

    const after = useStore.getState();
    expect(after.estimate.meta.catalogVersion).toBe(LATEST);
    // Nothing but the pin changed.
    expect({ ...after.estimate, meta: null }).toEqual({ ...parseEstimateJson(fixtureText), meta: null });
    expect(after.config).not.toBe(before);
    expect(after.config.pricing.version).toBe(LATEST);
    expect(storeTotal()).toBe(promised);
    expect(storeTotal()).not.toBe(pinnedTotal);
    expect(pinBanner(container)).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('prices an unknown catalog on the latest and offers to accept it', () => {
    setPinned(LATEST);
    const onLatest = useStore.getState().config;
    const total = storeTotal();

    setPinned('2031-06');
    // Same prices either way, so the config object is not replaced.
    expect(useStore.getState().config).toBe(onLatest);
    expect(storeTotal()).toBe(total);

    const { container } = render(<App />);
    const banner = pinBanner(container)!;
    expect(banner.textContent).toContain('“2031-06”');
    expect(banner.textContent).toContain(`priced on the newest bundled catalog, ${LATEST}`);
    const accept = within(banner).getByRole('button', { name: `Use ${LATEST}` });
    expect(accept.getAttribute('title')).toBeTruthy();
    fireEvent.click(accept);

    expect(useStore.getState().estimate.meta.catalogVersion).toBe(LATEST);
    expect(useStore.getState().config).toBe(onLatest);
    expect(storeTotal()).toBe(total);
    expect(pinBanner(container)).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('re-pins on Open JSON and returns to the latest on New', () => {
    setPinned(LATEST);
    const { container } = render(<App />);
    expect(pinBanner(container)).toBeNull();

    // What the Open JSON button does with the chosen file's text.
    const { update, overrides } = useStore.getState();
    act(() => update(() => parseEstimateJson(fixtureText, overrides)));
    expect(useStore.getState().config.pricing.version).toBe('2026-09');
    expect(priceEntry(useStore.getState().config.pricing, PACK).value).toBe(200);
    expect(pinBanner(container)?.textContent).toContain('priced on catalog 2026-09');

    fireEvent.click(within(container.querySelector('header.app-header') as HTMLElement).getByRole('button', { name: 'New' }));
    const fresh = useStore.getState();
    expect(fresh.estimate.meta.catalogVersion).toBe(LATEST);
    expect(fresh.config.pricing.version).toBe(LATEST);
    expect(pinBanner(container)).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('states how fresh the prices are and lists the stale ones', () => {
    setPinned(LATEST);
    const { container } = render(<App />);
    const banner = container.querySelector('.banner:not(.pin):not(.info)') as HTMLElement;
    const { pricing } = useStore.getState().config;
    const { count, stale, oldestAsOf, future } = priceFreshness(pricing, isoDateStamp());
    const summary = banner.querySelector('.price-freshness')?.textContent ?? '';

    expect(banner.textContent).toContain(`catalog ${pricing.version}`);
    // Never the old claim that every price is "as of" the catalog's date.
    expect(banner.textContent).not.toContain(`prices as of ${pricing.asOf}`);
    expect(summary).toContain(
      stale.length === 0
        ? `All ${count} prices were verified within the last 12 months`
        : `${count - stale.length} of ${count} prices were verified within the last 12 months; ${stale.length} `,
    );
    expect(summary).toContain(`oldest check ${oldestAsOf}`);
    if (future.length > 0) expect(summary).toContain(`${future.length} `);

    const listed = [...banner.querySelectorAll('details li')].map((li) => li.textContent ?? '');
    expect(listed).toHaveLength(stale.length + future.length);
    for (const e of stale) {
      expect(listed.some((t) => t.startsWith(`${e.label}:`) && t.endsWith(`last verified ${e.asOf}`)), e.id).toBe(true);
    }
    for (const f of future) {
      expect(listed.some((t) => t.startsWith(`${f.entry.label}:`) && t.includes(f.effectiveFrom)), f.entry.id).toBe(true);
    }
    if (listed.length > 0) {
      expect(banner.querySelector('details summary')?.getAttribute('title')).toBeTruthy();
    }
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('cites an announced price with the date it takes effect', () => {
    // 2026-12 carries the pack at its announced price; named explicitly so this keeps
    // testing that entry once a newer catalog is the latest.
    update2026_12WithCopilot();
    render(<App />);
    act(() => useStore.getState().setExplain({ kind: 'month', month: 12, title: 'Month 12' }));
    const cites = [...document.querySelectorAll('.drawer .cite')].map((c) => c.textContent ?? '');
    const pack = cites.find((c) => c.includes('per pack'));
    expect(pack).toContain('$250.00 per pack');
    expect(pack).toContain('as of 2026-12-01');
    expect(pack).toContain('announced price, effective from 2027-01-01');
    // An ordinary price shows only its check date.
    expect(cites.some((c) => c.includes('as of') && !c.includes('effective from'))).toBe(true);
    expect(consoleError.mock.calls).toEqual([]);
  });
});

function update2026_12WithCopilot(): void {
  const { update, overrides } = useStore.getState();
  update(() => {
    const e = parseEstimateJson(fixtureText, overrides);
    return { ...e, meta: { ...e.meta, catalogVersion: '2026-12' } };
  });
}

describe('Settings → Prices with per-entry customizations (jsdom)', () => {
  const pricesEditor = (container: HTMLElement) => {
    const section = [...container.querySelectorAll('#settings details.section')].find((d) =>
      d.querySelector('summary')?.textContent?.startsWith('Prices'),
    ) as HTMLElement;
    return { section, textarea: section.querySelector('textarea') as HTMLTextAreaElement };
  };
  const packPrice = () => priceEntry(useStore.getState().config.pricing, PACK).value;

  it('applies an edited price, keeps it across a reload, and reverts', async () => {
    // Pinned to 2026-09, so the editor shows that catalog and the pack at $200.
    useStore.getState().update(() => parseEstimateJson(fixtureText));
    const { container } = render(<App />);
    const { section, textarea } = pricesEditor(container);
    const shown = JSON.parse(textarea.value);
    expect(shown.version).toBe('2026-09');
    expect(shown.entries.find((e: { id: string }) => e.id === 'license.erpFull').value).toBe(210);

    shown.entries.find((e: { id: string }) => e.id === 'license.erpFull').value = 180;
    fireEvent.change(textarea, { target: { value: JSON.stringify(shown, null, 2) } });
    fireEvent.click(within(section).getByRole('button', { name: 'Validate & apply' }));

    const erpFull = () => priceEntry(useStore.getState().config.pricing, 'license.erpFull').value;
    expect(erpFull()).toBe(180);
    expect(packPrice()).toBe(200);
    expect(section.querySelector('summary')?.textContent).toContain('1 customized');
    expect(container.querySelector('.price-freshness')?.textContent).toContain('1 is customized in Settings');

    // One edit is one customization: repricing still moves the pack to the newer
    // catalog's price, where the old whole-section override froze it at $200.
    act(() => setPinned('2026-12'));
    expect(erpFull()).toBe(180);
    expect(packPrice()).toBe(250);

    // Reload: a fresh store reads the override back from localStorage.
    expect(loadSavedOverrides()?.pricing).toBeDefined();
    vi.resetModules();
    const reloaded = (await import('../../src/ui/store')).useStore;
    expect(reloaded).not.toBe(useStore);
    expect(priceEntry(reloaded.getState().config.pricing, 'license.erpFull').value).toBe(180);

    // Export overrides writes the stored override; importing it changes nothing.
    const exported = JSON.stringify(useStore.getState().overrides);
    const before = useStore.getState().config.pricing;
    act(() => useStore.getState().setOverrides(JSON.parse(exported)));
    expect(useStore.getState().config.pricing).toEqual(before);

    fireEvent.click(within(section).getByRole('button', { name: 'Revert to bundled default' }));
    expect(useStore.getState().overrides).toBeNull();
    expect(erpFull()).toBe(210);
    expect(section.querySelector('summary')?.textContent).not.toContain('customized');
    expect(loadSavedOverrides()).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });
});
