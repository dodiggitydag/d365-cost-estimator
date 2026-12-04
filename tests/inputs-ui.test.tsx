// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

// Wiring tests for the input-side fixes: the logic itself is unit-tested as pure
// functions (tests/engine/warnings.test.ts, tests/model/estimate.test.ts); these prove
// the buttons and the warning box actually reach it. jsdom only for this file.

// Same layout stubs as the app smoke test: Recharts needs a ResizeObserver and a
// non-zero element size before it renders anything.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
const CHART_SIZE = { clientWidth: 900, clientHeight: 320 } as const;

// src/ui/store.ts reads window.localStorage at import time, so the UI is imported
// only after the (per-file) jsdom storage has been emptied.
let App: typeof import('../src/ui/App').App;
let EnvPanel: typeof import('../src/ui/inputs/EnvPanel').EnvPanel;
let RolloutsSection: typeof import('../src/ui/rollouts/RolloutsSection').RolloutsSection;
let useStore: typeof import('../src/ui/store').useStore;

beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  for (const [prop, value] of Object.entries(CHART_SIZE)) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
  window.localStorage.clear();
  ({ App } = await import('../src/ui/App'));
  ({ EnvPanel } = await import('../src/ui/inputs/EnvPanel'));
  ({ RolloutsSection } = await import('../src/ui/rollouts/RolloutsSection'));
  ({ useStore } = await import('../src/ui/store'));
});

beforeEach(() => {
  useStore.getState().reset();
});

afterEach(() => {
  cleanup();
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const prop of Object.keys(CHART_SIZE)) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
});

const state = () => useStore.getState();
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('input warnings in the app', () => {
  it('shows nothing for a healthy estimate and a box at the top of Inputs otherwise', () => {
    const { container } = render(<App />);
    const inputs = container.querySelector('#inputs') as HTMLElement;
    expect(inputs.querySelector('.warnings')).toBeNull();

    // A mistyped license id, as it would arrive from a generated JSON file.
    act(() =>
      state().update((e) => ({ ...e, licenseSteps: [{ fromMonth: 1, counts: { erpFul: 500 } }] })),
    );

    const box = inputs.querySelector('.warnings') as HTMLElement;
    expect(box).not.toBeNull();
    expect(within(box).getByText(/Check the inputs \(1\)/)).toBeTruthy();
    expect(box.textContent).toContain('“erpFul”');
    // Above the panels, not buried inside one of them.
    expect(box.compareDocumentPosition(inputs.querySelector('.panels-grid') as Element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // The schedule box stays schedule-only.
    expect(container.querySelector('#schedule .warnings')).toBeNull();
  });
});

describe('Environments panel', () => {
  const removeButton = (name: string) =>
    within(screen.getByText(name).closest('.row') as HTMLElement).getByTitle(
      'Remove this environment from the plan',
    );
  const addInstance = (typeId: string) =>
    fireEvent.change(
      screen.getByText('Add instance').parentElement?.querySelector('select') as HTMLSelectElement,
      { target: { value: typeId } },
    );

  it('Remove works on a rule-derived environment saved without fromRule', () => {
    const custom = {
      id: 'PROD',
      typeId: 'PROD',
      name: 'Production (EU)',
      storageSteps: [{ fromMonth: 1, gb: { fscmData: 400 } }],
    };
    state().update((e) => ({ ...e, environments: [custom] }));
    render(<EnvPanel />);

    fireEvent.click(removeButton('Production (EU)'));
    // Gone from the plan and offered for restore — it used to stay on screen as a
    // freshly regenerated default "Production".
    expect(screen.queryByText('Production (EU)')).toBeNull();
    expect(screen.queryByText('Production', { selector: 'strong' })).toBeNull();
    expect(ids(state().result.schedule.instances)).not.toContain('PROD');
    expect(state().estimate.disabledEnvIds).toEqual(['PROD']);
    expect(state().estimate.environments).toEqual([custom]);

    // Restore brings back the customized row, not a default one.
    fireEvent.click(screen.getByTitle('Restore this environment'));
    expect(screen.getByText('Production (EU)')).toBeTruthy();
    expect(state().estimate.disabledEnvIds).toEqual([]);
  });

  it('Add instance always adds a row, even after an earlier added one was removed', () => {
    render(<EnvPanel />);
    addInstance('PERF');
    addInstance('PERF');
    expect(ids(state().estimate.environments)).toEqual(['PERF-x1', 'PERF-x2']);

    const firstAdded = state().estimate.environments[0].name;
    fireEvent.click(removeButton(firstAdded));
    // User-added rows are deleted outright, not parked under "Removed".
    expect(ids(state().estimate.environments)).toEqual(['PERF-x2']);
    expect(state().estimate.disabledEnvIds).toEqual([]);

    addInstance('PERF');
    expect(ids(state().estimate.environments)).toEqual(['PERF-x2', 'PERF-x3']);
    expect(
      ids(state().result.schedule.instances).filter((id) => id.startsWith('PERF')),
    ).toEqual(['PERF-x2', 'PERF-x3']);
  });
});

describe('Rollouts section', () => {
  const addRolloutButton = () => screen.getByRole('button', { name: '+ Add rollout' });

  it('Add rollout never reuses an id after a middle rollout is deleted', () => {
    render(<RolloutsSection />);
    fireEvent.click(addRolloutButton());
    fireEvent.click(addRolloutButton());
    expect(ids(state().estimate.rollouts)).toEqual(['rollout-1', 'rollout-2', 'rollout-3']);

    fireEvent.click(screen.getAllByTitle('Remove rollout')[1]);
    fireEvent.click(addRolloutButton());
    expect(ids(state().estimate.rollouts)).toEqual(['rollout-1', 'rollout-3', 'rollout-4']);

    // Removing the new row leaves its neighbour alone (a shared id took both).
    fireEvent.click(screen.getAllByTitle('Remove rollout')[2]);
    expect(ids(state().estimate.rollouts)).toEqual(['rollout-1', 'rollout-3']);
  });

  it('Add rollout survives a rollout whose phases were all deleted', () => {
    render(<RolloutsSection />);
    fireEvent.click(addRolloutButton());
    // Delete every phase of the last rollout — the UI allows it.
    const lastRow = () => screen.getAllByTitle('Remove rollout')[1].closest('tr') as HTMLElement;
    while (within(lastRow()).queryAllByTitle('Remove phase').length > 0) {
      fireEvent.click(within(lastRow()).getAllByTitle('Remove phase')[0]);
    }
    expect(state().estimate.rollouts[1].phases).toEqual([]);

    expect(() => fireEvent.click(addRolloutButton())).not.toThrow();
    expect(ids(state().estimate.rollouts)).toEqual(['rollout-1', 'rollout-2', 'rollout-3']);
    // After rollout 1's go-live (month 10), the latest anchor left.
    expect(state().estimate.rollouts[2].phases[0].startMonth).toBe(11);
  });

  it('+ phase gives every new phase its own id', () => {
    render(<RolloutsSection />);
    const addPhase = () => fireEvent.click(screen.getAllByTitle(/^Add a phase to this rollout/)[0]);
    addPhase();
    addPhase();
    const phaseIds = ids(state().estimate.rollouts[0].phases);
    expect(phaseIds.slice(-2)).toEqual(['rollout-1-p5', 'rollout-1-p6']);
    expect(new Set(phaseIds).size).toBe(phaseIds.length);
  });
});
