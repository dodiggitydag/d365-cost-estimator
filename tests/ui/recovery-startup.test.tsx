// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { priceEntry } from '../../src/engine';
import { defaultConfig, effectiveConfig, type ConfigOverrides } from '../../src/model/config';
import { newEstimate } from '../../src/model/estimate';
import { autosaveFlushed, captureDownloads, reloadApp, startApp, stubLayout, unstubLayout } from './harness';

// Starting the app over saved data it cannot use. Before this suite existed, a bad
// config override threw at module load on every reload (blank page), and a rejected
// autosave was replaced by a new estimate and overwritten on the first edit. Each
// case here asserts the three things that matter: the app mounts, a banner says what
// happened, and the raw saved text survives under a second key until the user acts.

// Written out, not imported: these names are a contract with data already sitting
// in users' browsers, so renaming one has to fail a test.
const ESTIMATE = 'd365-estimator.estimate';
const OVERRIDES = 'd365-estimator.config-overrides';
const REJECTED = 'd365-estimator.estimate.rejected';
const QUARANTINED = 'd365-estimator.config-overrides.quarantined';

const MISSING = 'price.that.does.not.exist';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const consoleError = vi.spyOn(console, 'error');
const confirmAnswer = vi.fn(() => true);
let capture: ReturnType<typeof captureDownloads>;

beforeAll(() => {
  stubLayout();
  vi.stubGlobal('confirm', confirmAnswer);
});

beforeEach(() => {
  capture = captureDownloads();
  confirmAnswer.mockClear();
  confirmAnswer.mockReturnValue(true);
  consoleError.mockClear();
});

afterEach(() => {
  cleanup();
  capture.restore();
  vi.doUnmock('../../src/model/configCheck');
  vi.doUnmock('../../src/engine');
});

afterAll(() => {
  unstubLayout();
  consoleError.mockRestore();
});

const stored = (key: string) => window.localStorage.getItem(key);
const banner = (container: HTMLElement, name: string) =>
  container.querySelector(`[data-banner="${name}"]`) as HTMLElement | null;
const appTotal = (container: HTMLElement) =>
  [...container.querySelectorAll('#estimate .cards .card')]
    .find((c) => c.querySelector('.label')?.textContent?.startsWith('Total over'))
    ?.querySelector('.value')?.textContent;
const expectTooltips = (el: HTMLElement) => {
  const controls = [...el.querySelectorAll('button, summary')];
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    expect(control.getAttribute('title'), control.textContent ?? '').toBeTruthy();
  }
};

/** Passes the schema; the engine throws on it as soon as a license is priced. */
function danglingOverrides(): ConfigOverrides {
  const licenses = defaultConfig().licenses;
  licenses.types.find((t) => t.id === 'erpFull')!.priceId = MISSING;
  return { licenses };
}

/** A real, loadable estimate with a name to recognise it by. */
function savedEstimate(name = 'Work I care about') {
  const estimate = newEstimate(defaultConfig());
  return { ...estimate, meta: { ...estimate.meta, name } };
}

describe('startup with config overrides that cannot be used (jsdom)', () => {
  it('starts on the defaults, keeps a schema-invalid override aside, and says so', async () => {
    const raw = JSON.stringify({ rules: 'not a list of rules' });
    const { App, useStore } = await startApp({ [OVERRIDES]: raw });

    // Running on the bundled defaults.
    expect(useStore.getState().overrides).toBeNull();
    expect(useStore.getState().config).toEqual(effectiveConfig(null));
    // Moved, not deleted and not left to be retried: exactly the text that was saved.
    expect(stored(QUARANTINED)).toBe(raw);
    expect(stored(OVERRIDES)).toBeNull();

    const { container } = render(<App />);
    expect(appTotal(container)).toMatch(/^\$[\d,]+/);
    const notice = banner(container, 'quarantined-overrides')!;
    expect(notice).not.toBeNull();
    expect(notice.textContent).toContain('Your saved customizations could not be used');
    expect(notice.textContent).toContain('started on the bundled defaults');
    expect(notice.textContent).toContain('do not match the settings format');
    expect(notice.textContent).toContain('rules:');
    expectTooltips(notice);
    expect(banner(container, 'rejected-estimate')).toBeNull();

    // Working on afterwards does not touch the kept copy.
    act(() => useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Carried on' } })));
    await autosaveFlushed();
    expect(JSON.parse(stored(ESTIMATE)!).meta.name).toBe('Carried on');
    expect(stored(QUARANTINED)).toBe(raw);
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('survives a reload without retrying them, then downloads and discards on request', async () => {
    const raw = JSON.stringify({ rules: 'not a list of rules' });
    await startApp({ [OVERRIDES]: raw });
    const { App, useStore } = await reloadApp();
    expect(useStore.getState().overrides).toBeNull();
    expect(useStore.getState().quarantinedOverrides?.raw).toBe(raw);
    expect(stored(OVERRIDES)).toBeNull();

    const { container } = render(<App />);
    const notice = banner(container, 'quarantined-overrides')!;
    expect(notice.textContent).toContain('do not match the settings format');

    fireEvent.click(within(notice).getByRole('button', { name: 'Download my customizations' }));
    expect(capture.downloads).toHaveLength(1);
    const file = await capture.downloads[0];
    expect(file.text).toBe(raw);
    expect(file.filename).toMatch(/^config-overrides .*\.json$/);
    // Downloading is not discarding.
    expect(stored(QUARANTINED)).toBe(raw);

    // Discard asks first; "no" keeps everything.
    confirmAnswer.mockReturnValue(false);
    fireEvent.click(within(notice).getByRole('button', { name: 'Discard them' }));
    expect(confirmAnswer).toHaveBeenCalledTimes(1);
    expect(stored(QUARANTINED)).toBe(raw);
    expect(banner(container, 'quarantined-overrides')).not.toBeNull();

    confirmAnswer.mockReturnValue(true);
    fireEvent.click(within(notice).getByRole('button', { name: 'Discard them' }));
    expect(stored(QUARANTINED)).toBeNull();
    expect(stored(`${QUARANTINED}.reason`)).toBeNull();
    expect(banner(container, 'quarantined-overrides')).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('keeps saved customizations whose only flaw is a rule for a removed environment type', async () => {
    // The engine ignores such a rule, so these customizations were working before
    // the validator existed. Setting them aside would take a house price list away
    // over something harmless; the stricter check is for new changes only.
    const rules = defaultConfig().rules;
    rules[0] = { ...rules[0], envTypeId: 'REMOVED' };
    const raw = JSON.stringify({ rules } satisfies ConfigOverrides);
    const { App, useStore } = await startApp({
      [OVERRIDES]: raw,
      [ESTIMATE]: JSON.stringify(savedEstimate()),
    });

    const state = useStore.getState();
    expect(state.overrides?.rules?.[0].envTypeId).toBe('REMOVED');
    expect(state.quarantinedOverrides).toBeNull();
    expect(stored(QUARANTINED)).toBeNull();
    expect(stored(OVERRIDES)).toBe(raw);

    const { container } = render(<App />);
    expect(appTotal(container)).toMatch(/^\$[\d,]+/);
    expect(banner(container, 'quarantined-overrides')).toBeNull();
    // Applying the same thing as a new change is still refused.
    expect(() => state.setOverrides({ rules })).toThrow(/REMOVED/);
  });

  it('does not throw on an override with a dangling reference, and names the reference', async () => {
    const overrides = danglingOverrides();
    const raw = JSON.stringify(overrides);
    const estimate = savedEstimate();
    const { App, useStore } = await startApp({
      [OVERRIDES]: raw,
      [ESTIMATE]: JSON.stringify(estimate),
    });

    const state = useStore.getState();
    expect(state.overrides).toBeNull();
    expect(priceEntry(state.config.pricing, 'license.erpFull').value).toBeGreaterThan(0);
    // The estimate was never the problem: it is open, on the defaults.
    expect(state.estimate.meta.name).toBe('Work I care about');
    expect(state.rejectedEstimate).toBeNull();
    expect(stored(REJECTED)).toBeNull();
    expect(stored(QUARANTINED)).toBe(raw);
    expect(stored(OVERRIDES)).toBeNull();

    const { container } = render(<App />);
    expect(appTotal(container)).toMatch(/^\$[\d,]+/);
    const notice = banner(container, 'quarantined-overrides')!;
    expect(notice.textContent).toContain('refer to things that do not exist');
    expect(notice.textContent).toContain('License type “erpFull”');
    expect(notice.textContent).toContain(MISSING);
    expect(banner(container, 'rejected-estimate')).toBeNull();

    // Carrying on, and customizing again, leaves the kept copy as it was.
    act(() => useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Carried on' } })));
    await autosaveFlushed();
    expect(JSON.parse(stored(ESTIMATE)!).meta.name).toBe('Carried on');
    const pricing = defaultConfig().pricing;
    pricing.entries.find((e) => e.id === 'license.erpFull')!.value = 123;
    act(() => useStore.getState().setOverrides({ pricing }));
    expect(stored(OVERRIDES)).not.toBeNull();
    expect(stored(QUARANTINED)).toBe(raw);
    expect(banner(container, 'quarantined-overrides')).not.toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('sets aside an override the validator passes but the first compute throws on', async () => {
    // The validator cannot know every way an engine lookup can fail, so the first
    // compute is guarded as well. Simulated by switching the validator off.
    vi.doMock('../../src/model/configCheck', () => ({
      configProblems: () => [],
      overridesProblems: () => [],
    }));
    const raw = JSON.stringify(danglingOverrides());
    const { App, useStore } = await startApp({ [OVERRIDES]: raw });

    expect(useStore.getState().overrides).toBeNull();
    expect(stored(QUARANTINED)).toBe(raw);
    expect(stored(OVERRIDES)).toBeNull();
    const { container } = render(<App />);
    const notice = banner(container, 'quarantined-overrides')!;
    expect(notice.textContent).toContain('could not be calculated with them');
    expect(notice.textContent).toContain(`Unknown price id: ${MISSING}`);
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('keeps using overrides that are fine', async () => {
    const pricing = defaultConfig().pricing;
    pricing.entries.find((e) => e.id === 'license.erpFull')!.value = 123;
    const { useStore } = await startApp({ [OVERRIDES]: JSON.stringify({ pricing }) });
    expect(priceEntry(useStore.getState().config.pricing, 'license.erpFull').value).toBe(123);
    expect(useStore.getState().quarantinedOverrides).toBeNull();
    expect(stored(QUARANTINED)).toBeNull();
    expect(stored(OVERRIDES)).not.toBeNull();
  });
});

describe('startup with an autosaved estimate that cannot be opened (jsdom)', () => {
  it('starts a new estimate, keeps the old one aside, and survives edits and a reload', async () => {
    // Fails the schema: the horizon is capped at 60 months.
    const raw = JSON.stringify({ ...savedEstimate(), horizonMonths: 999 });
    const first = await startApp({ [ESTIMATE]: raw });

    expect(first.useStore.getState().estimate.meta.name).toBe('');
    // Copied before the autosave slot can be written again.
    expect(stored(REJECTED)).toBe(raw);
    expect(stored(ESTIMATE)).toBe(raw);

    let { container } = render(<first.App />);
    expect(appTotal(container)).toMatch(/^\$[\d,]+/);
    let notice = banner(container, 'rejected-estimate')!;
    expect(notice).not.toBeNull();
    expect(notice.textContent).toContain('The estimate you last had open could not be opened');
    expect(notice.textContent).toContain('does not match the estimate format');
    expect(notice.textContent).toContain('horizonMonths');
    expectTooltips(notice);
    expect(banner(container, 'quarantined-overrides')).toBeNull();

    // The first edit used to be the moment the old estimate was destroyed.
    act(() =>
      first.useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Started over' } })),
    );
    await autosaveFlushed();
    expect(JSON.parse(stored(ESTIMATE)!).meta.name).toBe('Started over');
    expect(stored(REJECTED)).toBe(raw);

    // Reload: the new estimate opens, and the notice about the old one is still there.
    cleanup();
    const second = await reloadApp();
    expect(second.useStore.getState().estimate.meta.name).toBe('Started over');
    expect(second.useStore.getState().rejectedEstimate?.raw).toBe(raw);
    ({ container } = render(<second.App />));
    notice = banner(container, 'rejected-estimate')!;
    expect(notice.textContent).toContain('horizonMonths');

    fireEvent.click(within(notice).getByRole('button', { name: 'Download it' }));
    expect(capture.downloads).toHaveLength(1);
    const file = await capture.downloads[0];
    expect(file.text).toBe(raw);
    expect(file.filename).toMatch(/\.estimate\.json$/);
    expect(stored(REJECTED)).toBe(raw);

    confirmAnswer.mockReturnValue(false);
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    expect(stored(REJECTED)).toBe(raw);
    expect(banner(container, 'rejected-estimate')).not.toBeNull();

    confirmAnswer.mockReturnValue(true);
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    expect(stored(REJECTED)).toBeNull();
    expect(stored(`${REJECTED}.reason`)).toBeNull();
    expect(banner(container, 'rejected-estimate')).toBeNull();
    // The estimate started since is not part of what was dismissed.
    expect(JSON.parse(stored(ESTIMATE)!).meta.name).toBe('Started over');
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('does not bring the notice back after a dismissal when nothing was edited', async () => {
    const raw = JSON.stringify({ ...savedEstimate(), horizonMonths: 999 });
    const { App } = await startApp({ [ESTIMATE]: raw });
    const { container } = render(<App />);
    fireEvent.click(
      within(banner(container, 'rejected-estimate')!).getByRole('button', { name: 'Dismiss' }),
    );
    // The untouched autosave slot held the same unreadable text; it goes with the copy.
    expect(stored(ESTIMATE)).toBeNull();
    cleanup();

    const again = await reloadApp();
    expect(again.useStore.getState().rejectedEstimate).toBeNull();
    expect(banner(render(<again.App />).container, 'rejected-estimate')).toBeNull();
  });

  const reasons: { name: string; raw: string; says: string[] }[] = [
    {
      name: 'saved by a newer version',
      raw: JSON.stringify({ ...savedEstimate(), schemaVersion: 2 }),
      says: ['saved by a newer version of the estimator', 'file format 2', 'reads up to format 1'],
    },
    {
      name: 'not JSON at all',
      raw: '{"schemaVersion":1,"meta":{"name":"cut off mid-wri',
      says: ['not valid JSON', 'damaged or cut off'],
    },
    {
      name: 'missing a required part',
      raw: JSON.stringify({ ...savedEstimate(), rollouts: undefined }),
      says: ['does not match the estimate format', 'rollouts'],
    },
  ];
  for (const { name, raw, says } of reasons) {
    it(`gives the reason in plain words: ${name}`, async () => {
      const { App, useStore } = await startApp({ [ESTIMATE]: raw });
      expect(stored(REJECTED)).toBe(raw);
      expect(useStore.getState().rejectedEstimate?.raw).toBe(raw);
      const { container } = render(<App />);
      expect(appTotal(container)).toMatch(/^\$[\d,]+/);
      const text = banner(container, 'rejected-estimate')!.textContent ?? '';
      for (const fragment of says) expect(text).toContain(fragment);
      // Never the raw zod dump the old error paths printed.
      expect(text).not.toContain('"code"');
      expect(consoleError.mock.calls).toEqual([]);
    });
  }

  it('handles unusable overrides and an unreadable estimate at once', async () => {
    const overridesRaw = JSON.stringify(danglingOverrides());
    const estimateRaw = JSON.stringify({ ...savedEstimate(), schemaVersion: 2 });
    const { App, useStore } = await startApp({
      [OVERRIDES]: overridesRaw,
      [ESTIMATE]: estimateRaw,
    });
    expect(useStore.getState().overrides).toBeNull();
    expect(stored(QUARANTINED)).toBe(overridesRaw);
    expect(stored(REJECTED)).toBe(estimateRaw);

    const { container } = render(<App />);
    expect(appTotal(container)).toMatch(/^\$[\d,]+/);
    expect(banner(container, 'quarantined-overrides')).not.toBeNull();
    expect(banner(container, 'rejected-estimate')).not.toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('blames the estimate, not the overrides, when it is the estimate that cannot be calculated', async () => {
    // An estimate that passes the schema and still makes the engine throw, whatever
    // the config. The overrides are fine and must stay in use.
    vi.doMock('../../src/engine', async (importOriginal) => {
      const engine = await importOriginal<typeof import('../../src/engine')>();
      return {
        ...engine,
        computeEstimate: (...args: Parameters<typeof engine.computeEstimate>) => {
          if (args[0].meta.name === 'Poison') throw new Error('engine fell over');
          return engine.computeEstimate(...args);
        },
      };
    });
    const pricing = defaultConfig().pricing;
    pricing.entries.find((e) => e.id === 'license.erpFull')!.value = 123;
    const overridesRaw = JSON.stringify({ pricing });
    const estimateRaw = JSON.stringify(savedEstimate('Poison'));
    const { App, useStore } = await startApp({
      [OVERRIDES]: overridesRaw,
      [ESTIMATE]: estimateRaw,
    });

    const state = useStore.getState();
    expect(priceEntry(state.config.pricing, 'license.erpFull').value).toBe(123);
    expect(state.quarantinedOverrides).toBeNull();
    expect(stored(OVERRIDES)).toBe(overridesRaw);
    expect(stored(QUARANTINED)).toBeNull();
    expect(state.estimate.meta.name).toBe('');
    expect(stored(REJECTED)).toBe(estimateRaw);

    const { container } = render(<App />);
    const notice = banner(container, 'rejected-estimate')!;
    expect(notice.textContent).toContain('It could not be calculated: engine fell over');
    expect(banner(container, 'quarantined-overrides')).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });
});
