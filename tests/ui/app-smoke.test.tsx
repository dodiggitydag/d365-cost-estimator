// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { byCategoryMonth, byEnvMonth, CATEGORY_LABELS } from '../../src/engine';

// Runtime smoke test: mounts the whole app in jsdom, so a dependency bump (React,
// Recharts, zustand, zod) that type-checks but breaks at render time fails here.
// Only this file runs in jsdom; every other suite stays on the node environment.

// jsdom does no layout: it has no ResizeObserver and every element measures 0×0, so
// Recharts' ResponsiveContainer would never draw the chart. Stub the observer and
// give elements a size, which is enough for the bar chart to render real SVG.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
const CHART_SIZE = { clientWidth: 900, clientHeight: 320 } as const;

// src/ui/store.ts reads window.localStorage at import time, so the app is imported
// only after the (per-file) jsdom storage has been emptied.
let App: typeof import('../../src/ui/App').App;
let useStore: typeof import('../../src/ui/store').useStore;

const consoleError = vi.spyOn(console, 'error');

beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  for (const [prop, value] of Object.entries(CHART_SIZE)) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
  window.localStorage.clear();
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

describe('App smoke test (jsdom)', () => {
  it('mounts every section of the default estimate without throwing', () => {
    const { container } = render(<App />);

    // Header: title, estimate name box, section nav, and the file actions.
    const header = container.querySelector('header.app-header') as HTMLElement;
    expect(header).not.toBeNull();
    expect(within(header).getByRole('heading', { level: 1 }).textContent).toBe(
      'D365 F&SCM Cost Estimator',
    );
    expect(within(header).getByPlaceholderText('Estimate name')).toBeTruthy();
    for (const name of ['Save JSON', 'Open JSON', 'Export .xlsx', 'New']) {
      expect(within(header).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(header).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '#inputs',
      '#rollouts',
      '#schedule',
      '#estimate',
      '#settings',
    ]);

    // Inputs: all six panels.
    const inputs = container.querySelector('#inputs') as HTMLElement;
    const panelTitles = [...inputs.querySelectorAll('.panel-col > details.section > summary')].map(
      (s) => s.textContent?.trim(),
    );
    expect(panelTitles).toEqual([
      'Team',
      'Copilot Studio agents',
      'Other cost items',
      'Licenses & users',
      'Commerce (e-commerce & APIs)',
      'Environments & storage demand',
    ]);
    expect(within(inputs).getByText('Concurrent developers')).toBeTruthy();

    // Rollout waves section rendered something.
    expect(container.querySelector('#rollouts')?.children.length).toBeGreaterThan(1);

    // Environment plan grid: one row per scheduled instance, one cell per month.
    const { estimate, result } = useStore.getState();
    const grid = container.querySelector('#schedule table.schedule') as HTMLElement;
    expect(grid).not.toBeNull();
    const rowNames = [...grid.querySelectorAll('tbody td.env-name')].map((td) => td.textContent);
    expect(rowNames).toEqual(result.schedule.instances.map((i) => i.name));
    expect(rowNames).toContain('Production');
    const prodRow = within(grid).getByText('Production').closest('tr') as HTMLElement;
    expect(prodRow.querySelectorAll('td.cell').length).toBe(estimate.horizonMonths);
    expect(prodRow.querySelectorAll('td.cell.active').length).toBeGreaterThan(0);

    // Estimate dashboard: year cards plus the two summary cards, with real money.
    const dashboard = container.querySelector('#estimate') as HTMLElement;
    const cardLabels = [...dashboard.querySelectorAll('.cards .card .label')].map((l) =>
      l.textContent?.trim(),
    );
    expect(cardLabels).toContain('Avg active month');
    expect(cardLabels).toContain(`Total over ${estimate.horizonMonths} months`);
    expect(cardLabels.length).toBeGreaterThanOrEqual(3);
    for (const value of dashboard.querySelectorAll('.cards .card .value')) {
      expect(value.textContent).toMatch(/^\$[\d,]+/);
    }
    expect(within(dashboard).getByText('Category × year')).toBeTruthy();
    expect(within(dashboard).getByText('Grand total')).toBeTruthy();

    // Settings: the six config editors (five catalogs + starter cost items), each holding its section as JSON.
    const settings = container.querySelector('#settings') as HTMLElement;
    expect(settings.querySelectorAll('textarea.json-editor').length).toBe(6);

    // React reports render-time problems (and deprecated API use) through console.error.
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('draws the monthly cost chart with one bar series per stack key', () => {
    const { container } = render(<App />);
    const { estimate, result } = useStore.getState();
    const months = estimate.horizonMonths;
    const chart = container.querySelector('#estimate .recharts-responsive-container') as HTMLElement;
    expect(chart).not.toBeNull();
    expect(chart.querySelector('.recharts-wrapper > svg.recharts-surface')).not.toBeNull();
    const legend = () =>
      [...chart.querySelectorAll('.recharts-legend-item-text')].map((e) => e.textContent);

    // Default stacking: one <Bar> per cost category, one rectangle per month each.
    const categories = [...byCategoryMonth(result.lines, months).keys()].map((c) => CATEGORY_LABELS[c]);
    expect(categories.length).toBeGreaterThan(1);
    expect(chart.querySelectorAll('.recharts-bar').length).toBe(categories.length);
    expect(chart.querySelectorAll('.recharts-bar-rectangle').length).toBe(categories.length * months);
    expect(legend()).toEqual(categories);

    // Clicking a bar opens that month's explanation (Recharts hands the handler the
    // data index as its second argument; the month is index + 1).
    const firstSeries = chart.querySelector('.recharts-bar') as Element;
    fireEvent.click(firstSeries.querySelectorAll('.recharts-bar-rectangle')[4]);
    expect(useStore.getState().explain).toMatchObject({ kind: 'month', month: 5 });
    expect(screen.getByText('Month 5 — all cost lines')).toBeTruthy();

    // Stack by environment: the legend must stay in stack (colour) order. Recharts 3
    // sorts legend entries by label by default; the environment names are not in
    // alphabetical order, so this fails if the Legend's itemSorter={null} is dropped.
    const environments = [...byEnvMonth(result.lines, months).keys()];
    expect(environments).not.toEqual([...environments].sort());
    const stackBy = container.querySelector('#estimate .chart-panel select') as HTMLSelectElement;
    fireEvent.change(stackBy, { target: { value: 'environment' } });
    expect(chart.querySelectorAll('.recharts-bar').length).toBe(environments.length);
    expect(legend()).toEqual(environments);

    expect(consoleError.mock.calls).toEqual([]);
  });

  it('recomputes and re-renders when an input changes', () => {
    const { container } = render(<App />);
    const total = () =>
      [...container.querySelectorAll('#estimate .cards .card')]
        .find((c) => c.querySelector('.label')?.textContent?.startsWith('Total over'))
        ?.querySelector('.value')?.textContent;
    const before = total();

    const devs = screen.getByText('Concurrent developers').parentElement?.querySelector('input');
    expect(devs).toBeTruthy();
    const current = useStore.getState().estimate.team.concurrentDevs;
    fireEvent.change(devs as HTMLInputElement, { target: { value: String(current + 3) } });

    expect(useStore.getState().estimate.team.concurrentDevs).toBe(current + 3);
    expect(total()).not.toBe(before);
    expect(consoleError.mock.calls).toEqual([]);
  });
});
