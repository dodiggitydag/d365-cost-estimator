// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { CATEGORY_LABELS, yearBuckets } from '../../src/engine';

// "An explanation for every dollar": these tests drive the real gestures that open the
// explanation drawer and check that it explains the thing that was clicked, without
// changing the estimate on the way. Setup mirrors app-smoke.test.tsx.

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
  // The store is module-global: start every test from a fresh default estimate.
  useStore.getState().reset();
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const prop of Object.keys(CHART_SIZE)) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
  consoleError.mockRestore();
});

/** A cell the rules schedule (or leave off) in the default estimate, with its <td>. */
function findCell(container: HTMLElement, scheduled: boolean) {
  const { result } = useStore.getState();
  for (const [rowIdx, inst] of result.schedule.instances.entries()) {
    const mIdx = result.schedule.cells[inst.id].findIndex(
      (c) => !c.overridden && c.ruleIds.length > 0 === scheduled,
    );
    if (mIdx < 0) continue;
    const td = () =>
      container
        .querySelectorAll('#schedule table.schedule tbody tr')
        [rowIdx].querySelectorAll('td.cell')[mIdx] as HTMLElement;
    const cell = () => useStore.getState().result.schedule.cells[inst.id][mIdx];
    return { inst, month: mIdx + 1, td, cell };
  }
  throw new Error(`no ${scheduled ? 'rule-scheduled' : 'unscheduled'} cell in the default estimate`);
}

const drawer = (container: HTMLElement) => container.querySelector('.drawer') as HTMLElement | null;
const overrides = () => useStore.getState().estimate.gridOverrides;

/** What a browser fires for a double-click: two full clicks, then dblclick. */
function doubleClick(el: () => HTMLElement): void {
  fireEvent.mouseDown(el(), { button: 0 });
  fireEvent.mouseUp(el(), { button: 0 });
  fireEvent.click(el(), { button: 0 });
  fireEvent.mouseDown(el(), { button: 0 });
  fireEvent.mouseUp(el(), { button: 0 });
  fireEvent.click(el(), { button: 0 });
  fireEvent.dblClick(el(), { button: 0 });
}

describe('schedule grid: explaining a cell', () => {
  it('double-clicking a rule-scheduled cell explains it without leaving an override', () => {
    const { container } = render(<App />);
    const { inst, month, td, cell } = findCell(container, true);
    const ruleIds = [...cell().ruleIds];
    expect(overrides()).toEqual([]);
    expect(td().classList.contains('active')).toBe(true);

    // The literal sequence from the bug report.
    fireEvent.mouseDown(td(), { button: 0 });
    // Mid-gesture the first mousedown really has toggled the cell off...
    expect(cell().active).toBe(false);
    fireEvent.mouseUp(td(), { button: 0 });
    fireEvent.mouseDown(td(), { button: 0 });
    fireEvent.mouseUp(td(), { button: 0 });
    fireEvent.dblClick(td(), { button: 0 });

    // ...and the second has put it back as the rules had it, with nothing stored.
    expect(overrides()).toEqual([]);
    expect(cell()).toMatchObject({ active: true, overridden: false, ruleIds });
    expect(td().classList.contains('active')).toBe(true);
    expect(td().classList.contains('overridden')).toBe(false);

    // The drawer shows the rule rationale, not a "manual override" badge.
    const open = drawer(container) as HTMLElement;
    expect(open).not.toBeNull();
    expect(open.querySelector('h2')?.textContent).toBe(`${inst.name} — month ${month}`);
    expect(open.querySelector('.badge.override')).toBeNull();
    const { config } = useStore.getState();
    for (const rid of ruleIds) {
      const rationale = config.rules.find((r) => r.id === rid)?.rationale as string;
      expect(rationale).toBeTruthy();
      expect(open.textContent).toContain(rationale);
    }
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('double-clicking an unscheduled cell does not switch it on', () => {
    const { container } = render(<App />);
    const { td, cell } = findCell(container, false);
    expect(cell().active).toBe(false);

    doubleClick(td);

    expect(overrides()).toEqual([]);
    expect(cell()).toMatchObject({ active: false, overridden: false });
    const open = drawer(container) as HTMLElement;
    expect(open.textContent).toContain('No rule schedules this environment in this month');
    expect(open.textContent).toContain('OFF this month');
  });

  it('Alt+click explains a cell without toggling it at any point', () => {
    const { container } = render(<App />);
    const { inst, month, td, cell } = findCell(container, true);
    const estimateBefore = useStore.getState().estimate;

    fireEvent.mouseDown(td(), { button: 0, altKey: true });
    expect(cell().active).toBe(true);
    fireEvent.mouseUp(td(), { button: 0, altKey: true });
    fireEvent.click(td(), { button: 0, altKey: true });

    expect(overrides()).toEqual([]);
    expect(cell()).toMatchObject({ active: true, overridden: false });
    expect(useStore.getState().explain).toMatchObject({
      kind: 'cell',
      envInstanceId: inst.id,
      month,
    });
    expect(drawer(container)?.querySelector('.badge.override')).toBeNull();

    // An Alt+mousedown must not arm drag-painting either: moving on to the next cell
    // with the button still down changes nothing.
    fireEvent.mouseDown(td(), { button: 0, altKey: true });
    fireEvent.mouseEnter(td().nextElementSibling ?? (td().previousElementSibling as Element));
    expect(overrides()).toEqual([]);
    // Not even a no-op write: the estimate object is the one we started with.
    expect(useStore.getState().estimate).toBe(estimateBefore);
  });

  it('a single click on a rule cell is still stored as an override, and right-click reverts it', () => {
    const { container } = render(<App />);
    const { inst, month, td, cell } = findCell(container, true);
    const ruleIds = [...cell().ruleIds];

    fireEvent.mouseDown(td(), { button: 0 });
    fireEvent.mouseUp(td(), { button: 0 });
    fireEvent.click(td(), { button: 0 });

    expect(overrides()).toEqual([{ envInstanceId: inst.id, month, active: false }]);
    expect(cell()).toMatchObject({ active: false, overridden: true });
    expect(td().classList.contains('overridden')).toBe(true);
    expect(td().classList.contains('active')).toBe(false);
    // A plain click toggles; it does not open the explanation.
    expect(drawer(container)).toBeNull();

    // Explaining the overridden cell shows the badge AND the rule it overrides.
    fireEvent.click(td(), { button: 0, altKey: true });
    const open = drawer(container) as HTMLElement;
    expect(open.querySelector('.badge.override')?.textContent).toBe('manual override');
    expect(open.textContent).toContain('Overrides the rule');
    const { config } = useStore.getState();
    for (const rid of ruleIds) {
      expect(open.textContent).toContain(config.rules.find((r) => r.id === rid)?.rationale);
    }
    expect(overrides()).toHaveLength(1);
    act(() => useStore.getState().setExplain(null));

    fireEvent.contextMenu(td());
    expect(overrides()).toEqual([]);
    expect(cell()).toMatchObject({ active: true, overridden: false });
    expect(td().classList.contains('overridden')).toBe(false);
    expect(td().classList.contains('active')).toBe(true);
  });

  it('an override on an unscheduled cell says no rule schedules that month', () => {
    const { container } = render(<App />);
    const { inst, month, td, cell } = findCell(container, false);

    fireEvent.mouseDown(td(), { button: 0 });
    fireEvent.mouseUp(td(), { button: 0 });
    expect(overrides()).toEqual([{ envInstanceId: inst.id, month, active: true }]);
    expect(cell()).toMatchObject({ active: true, overridden: true });

    fireEvent.click(td(), { button: 0, altKey: true });
    const open = drawer(container) as HTMLElement;
    expect(open.querySelector('.badge.override')).not.toBeNull();
    expect(open.textContent).toContain('No rule schedules this environment in this month');
  });

  it('drag-painting back over an overridden cell clears the override instead of stacking one', () => {
    const { container } = render(<App />);
    const { result } = useStore.getState();
    // Two neighbouring rule-scheduled months in one row.
    const inst = result.schedule.instances.find((i) =>
      result.schedule.cells[i.id].some((c, m, row) => c.ruleIds.length && row[m + 1]?.ruleIds.length),
    );
    expect(inst).toBeTruthy();
    const row = result.schedule.cells[inst!.id];
    const first = row.findIndex((c, m) => c.ruleIds.length && row[m + 1]?.ruleIds.length);
    const rowIdx = result.schedule.instances.indexOf(inst!);
    const td = (m: number) =>
      container
        .querySelectorAll('#schedule table.schedule tbody tr')
        [rowIdx].querySelectorAll('td.cell')[m] as HTMLElement;

    // Drag off across both cells: two genuine overrides.
    fireEvent.mouseDown(td(first), { button: 0 });
    fireEvent.mouseEnter(td(first + 1));
    fireEvent.mouseUp(td(first + 1), { button: 0 });
    expect(overrides()).toHaveLength(2);

    // Drag back on: both return to the rule and nothing stays stored.
    fireEvent.mouseDown(td(first), { button: 0 });
    fireEvent.mouseEnter(td(first + 1));
    fireEvent.mouseUp(td(first + 1), { button: 0 });
    expect(overrides()).toEqual([]);
    expect(td(first).classList.contains('overridden')).toBe(false);
    expect(td(first + 1).classList.contains('overridden')).toBe(false);
  });

  it('describes the real gestures in the help text', () => {
    const { container } = render(<App />);
    const help = [...container.querySelectorAll('#schedule p.help')].map((p) => p.textContent).join(' ');
    expect(help).not.toContain('click a cell for the why');
    expect(help).toContain('Alt+click');
    expect(help).toContain('double-click');
    expect(help).toContain('right-click');
  });
});

describe('Category × year: a clicked figure opens the lines that sum to it', () => {
  function table(container: HTMLElement): HTMLTableElement {
    const heading = [...container.querySelectorAll('#estimate .chart-panel > strong')].find(
      (s) => s.textContent === 'Category × year',
    ) as HTMLElement;
    return heading.parentElement?.querySelector('table.report') as HTMLTableElement;
  }
  const drawerTotal = (container: HTMLElement) =>
    container.querySelector('.drawer .explain-total')?.textContent;
  const drawerTitle = (container: HTMLElement) =>
    container.querySelector('.drawer h2')?.textContent;

  /** Click every figure in the table and compare the drawer with what was clicked. */
  function checkEveryFigure(container: HTMLElement, start: { y: number; m: number } | null): void {
    const { estimate } = useStore.getState();
    const buckets = yearBuckets(estimate.horizonMonths, start);
    expect(buckets.length).toBeGreaterThan(1);
    const span = (i: number) =>
      buckets[i].from === buckets[i].to
        ? `month ${buckets[i].from}`
        : `months ${buckets[i].from}–${buckets[i].to}`;

    const headers = [...table(container).querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headers).toEqual(['Category', ...buckets.map((b) => b.label), 'Total']);

    const rows = [...table(container).querySelectorAll('tbody tr')];
    expect(rows.length).toBeGreaterThan(2);
    let yearCellsThatDifferFromRowTotal = 0;
    for (const row of rows) {
      const cells = [...row.querySelectorAll('td')] as HTMLElement[];
      const rowLabel = cells[0].textContent as string;
      const isGrand = row.classList.contains('total');
      const subject = isGrand ? 'All categories' : rowLabel;
      const rowTotal = cells[cells.length - 1];

      cells.slice(1, -1).forEach((cell, i) => {
        expect(cell.getAttribute('title')).toBeTruthy();
        fireEvent.click(cell);
        expect(drawerTitle(container)).toBe(`${subject} — ${buckets[i].label} (${span(i)})`);
        expect(drawerTotal(container)).toBe(cell.textContent);
        expect(useStore.getState().explain).toMatchObject({
          kind: isGrand ? 'total' : 'category',
          fromMonth: buckets[i].from,
          toMonth: buckets[i].to,
        });
        if (cell.textContent !== rowTotal.textContent) yearCellsThatDifferFromRowTotal++;
      });

      expect(rowTotal.getAttribute('title')).toBeTruthy();
      fireEvent.click(rowTotal);
      expect(drawerTitle(container)).toBe(`${subject} — all months`);
      expect(drawerTotal(container)).toBe(rowTotal.textContent);
    }
    // Guards the test itself: if every year figure equalled its row total, opening
    // "all months" for a year cell (the original bug) would pass unnoticed.
    expect(yearCellsThatDifferFromRowTotal).toBeGreaterThan(0);
  }

  it('elapsed years: every cell, row total and grand total matches its drawer', () => {
    const { container } = render(<App />);
    expect(useStore.getState().estimate.startYearMonth).toBeUndefined();
    checkEveryFigure(container, null);

    // Spot-check the title format and the grand-total corner against the engine.
    const firstCategory = table(container).querySelector('tbody tr') as HTMLElement;
    fireEvent.click(firstCategory.querySelectorAll('td')[2]);
    expect(drawerTitle(container)).toBe(
      `${firstCategory.querySelector('td')?.textContent} — Year 2 (months 13–24)`,
    );
    expect(Object.values(CATEGORY_LABELS)).toContain(firstCategory.querySelector('td')?.textContent);

    const corner = table(container).querySelector('tbody tr.total td:last-child') as HTMLElement;
    fireEvent.click(corner);
    const all = useStore.getState().result.lines;
    expect(container.querySelector('.drawer p.muted')?.textContent).toContain(
      `${all.length} cost lines`,
    );
    expect(drawerTotal(container)).toBe(corner.textContent);
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('calendar years: partial first and last buckets match their drawers too', () => {
    const { container } = render(<App />);
    // An October start makes the first calendar bucket 3 months and the last partial.
    act(() => useStore.getState().update((e) => ({ ...e, startYearMonth: '2026-10' })));
    const yearMode = [...container.querySelectorAll('#estimate .cards select')].find((s) =>
      [...s.querySelectorAll('option')].some((o) => o.value === 'calendar'),
    ) as HTMLSelectElement;
    expect(yearMode).toBeTruthy();
    fireEvent.change(yearMode, { target: { value: 'calendar' } });

    checkEveryFigure(container, { y: 2026, m: 10 });

    const firstCategory = table(container).querySelector('tbody tr') as HTMLElement;
    fireEvent.click(firstCategory.querySelectorAll('td')[1]);
    expect(drawerTitle(container)).toBe(
      `${firstCategory.querySelector('td')?.textContent} — 2026 (months 1–3)`,
    );
    // The drawer lists only lines from the bucket's months.
    const badges = [...container.querySelectorAll('.drawer .explain-line .badge')]
      .map((b) => b.textContent ?? '')
      .filter((t) => t.startsWith('month '));
    expect(badges.length).toBeGreaterThan(0);
    expect(badges.filter((b) => !['month 1', 'month 2', 'month 3'].includes(b))).toEqual([]);
    expect(consoleError.mock.calls).toEqual([]);
  });
});
