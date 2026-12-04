// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { priceEntry } from '../../src/engine';
import { defaultConfig } from '../../src/model/config';
import { ErrorBoundary } from '../../src/ui/ErrorBoundary';
import { autosaveFlushed, captureDownloads, startApp, stubLayout, unstubLayout } from './harness';

// The guards on a running app: Settings refuses a config it could not compute with
// (before saving it), an edit the engine throws on is not applied or autosaved, a
// render that throws lands on a recovery screen, and Open JSON asks before it
// replaces the estimate on screen.

const ESTIMATE = 'd365-estimator.estimate';
const OVERRIDES = 'd365-estimator.config-overrides';
const REJECTED = 'd365-estimator.estimate.rejected';
const QUARANTINED = 'd365-estimator.config-overrides.quarantined';
const MISSING = 'price.that.does.not.exist';

// A frozen export, read and never written: something real for Open JSON to open.
const fixtureText = readFileSync(
  join(__dirname, '..', 'compat', 'fixtures', '2026-09-step-cost-mode.estimate.json'),
  'utf-8',
);

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const consoleError = vi.spyOn(console, 'error');
const confirmAnswer = vi.fn((_message?: string) => true);
let capture: ReturnType<typeof captureDownloads>;
let App: Awaited<ReturnType<typeof startApp>>['App'];
let useStore: Awaited<ReturnType<typeof startApp>>['useStore'];

beforeAll(() => {
  stubLayout();
  vi.stubGlobal('confirm', confirmAnswer);
});

beforeEach(async () => {
  capture = captureDownloads();
  confirmAnswer.mockClear();
  confirmAnswer.mockReturnValue(true);
  // Every test starts from a clean browser: no saved estimate, no overrides.
  ({ App, useStore } = await startApp());
  consoleError.mockClear();
});

afterEach(() => {
  cleanup();
  capture.restore();
});

afterAll(() => {
  unstubLayout();
  consoleError.mockRestore();
});

const stored = (key: string) => window.localStorage.getItem(key);

/** What a file <input> hands the app, without depending on jsdom's File.text(). */
const pickFile = (input: HTMLInputElement, text: string) =>
  fireEvent.change(input, { target: { files: [{ name: 'picked.json', text: async () => text }] } });

function settingsSection(container: HTMLElement, title: string) {
  const section = [...container.querySelectorAll('#settings details.section')].find((d) =>
    d.querySelector('summary')?.textContent?.startsWith(title),
  ) as HTMLElement;
  return {
    section,
    textarea: section.querySelector('textarea') as HTMLTextAreaElement,
    fileInput: section.querySelector('input[type="file"]') as HTMLInputElement,
    error: () => section.querySelector('.error-text')?.textContent ?? null,
  };
}

/** The license section with one type priced by an id that is not in Prices. */
function danglingLicenses() {
  const licenses = defaultConfig().licenses;
  licenses.types.find((t) => t.id === 'erpFull')!.priceId = MISSING;
  return licenses;
}

describe('Settings refuses a config with a dangling reference (jsdom)', () => {
  it('rejects Validate & apply with the reason, and writes nothing', () => {
    const { container } = render(<App />);
    const before = useStore.getState();
    const licenses = settingsSection(container, 'License types');

    fireEvent.change(licenses.textarea, {
      target: { value: JSON.stringify(danglingLicenses(), null, 2) },
    });
    fireEvent.click(within(licenses.section).getByRole('button', { name: 'Validate & apply' }));

    expect(licenses.error()).toContain('refer to things that do not exist');
    expect(licenses.error()).toContain('License type “erpFull”');
    expect(licenses.error()).toContain(MISSING);
    // Nothing reached storage, so a reload cannot trip over it…
    expect(stored(OVERRIDES)).toBeNull();
    expect(stored(QUARANTINED)).toBeNull();
    // …and the app is still running on exactly what it had.
    const after = useStore.getState();
    expect(after.overrides).toBeNull();
    expect(after.config).toBe(before.config);
    expect(after.result).toBe(before.result);
    // The rejected text stays in the editor to be corrected.
    expect(licenses.textarea.value).toContain(MISSING);
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('still applies and saves a valid edit, and clears the earlier error', () => {
    const { container } = render(<App />);
    const licenses = settingsSection(container, 'License types');
    const apply = () =>
      fireEvent.click(within(licenses.section).getByRole('button', { name: 'Validate & apply' }));

    fireEvent.change(licenses.textarea, { target: { value: JSON.stringify(danglingLicenses()) } });
    apply();
    expect(licenses.error()).not.toBeNull();

    const valid = defaultConfig().licenses;
    valid.copilot.creditsPerPack = 12345;
    fireEvent.change(licenses.textarea, { target: { value: JSON.stringify(valid) } });
    apply();
    expect(licenses.error()).toBeNull();
    expect(useStore.getState().config.licenses.copilot.creditsPerPack).toBe(12345);
    expect(JSON.parse(stored(OVERRIDES)!).licenses.copilot.creditsPerPack).toBe(12345);
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('rejects a section import the same way', async () => {
    const { container } = render(<App />);
    const licenses = settingsSection(container, 'License types');
    pickFile(licenses.fileInput, JSON.stringify(danglingLicenses()));

    await waitFor(() => expect(licenses.error()).not.toBeNull());
    expect(licenses.error()).toContain('Import failed');
    expect(licenses.error()).toContain('License type “erpFull”');
    expect(stored(OVERRIDES)).toBeNull();
    expect(useStore.getState().overrides).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('rejects a whole config-overrides.json the same way, in the page rather than an alert', async () => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const { container } = render(<App />);
    const settings = container.querySelector('#settings') as HTMLElement;
    const importButton = within(settings).getByRole('button', { name: 'Import overrides…' });
    const fileInput = importButton.nextElementSibling as HTMLInputElement;
    expect(fileInput.type).toBe('file');

    // Two sections, each fine alone: an environment type using a price nobody defines.
    const environments = defaultConfig().environments;
    environments[0].componentPriceIds.push(MISSING);
    pickFile(fileInput, JSON.stringify({ environments, rules: defaultConfig().rules }));

    const error = () => settings.querySelector(':scope > div > .error-text')?.textContent ?? null;
    await waitFor(() => expect(error()).not.toBeNull());
    expect(error()).toContain('Import failed, nothing was changed');
    expect(error()).toContain(`Environment type “${environments[0].id}”`);
    expect(error()).toContain(MISSING);
    expect(stored(OVERRIDES)).toBeNull();
    expect(useStore.getState().overrides).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    // The Settings import buttons replace config, not the estimate: no confirmation.
    expect(confirmAnswer).not.toHaveBeenCalled();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('refuses to revert a section another customized section depends on', () => {
    // Prices gains an entry and a license type is priced by it. Reverting Prices
    // alone would leave that license type pointing at nothing.
    const pricing = defaultConfig().pricing;
    pricing.entries.push({ ...pricing.entries[0], id: MISSING, value: 77 });
    act(() => useStore.getState().setOverrides({ pricing, licenses: danglingLicenses() }));
    expect(priceEntry(useStore.getState().config.pricing, MISSING).value).toBe(77);
    const saved = stored(OVERRIDES);

    const { container } = render(<App />);
    const prices = settingsSection(container, 'Prices');
    fireEvent.click(within(prices.section).getByRole('button', { name: 'Revert to bundled default' }));

    expect(prices.error()).toContain('Not reverted');
    expect(prices.error()).toContain('License type “erpFull”');
    expect(stored(OVERRIDES)).toBe(saved);
    expect(useStore.getState().overrides?.pricing).toBeDefined();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('setOverrides throws, changing nothing, when asked directly', () => {
    const before = useStore.getState();
    expect(() => before.setOverrides({ licenses: danglingLicenses() })).toThrow(MISSING);
    expect(useStore.getState().config).toBe(before.config);
    expect(useStore.getState().overrides).toBeNull();
    expect(stored(OVERRIDES)).toBeNull();
  });
});

describe('an edit the engine cannot compute (jsdom)', () => {
  it('keeps the estimate and result on screen, says why, and does not autosave', async () => {
    const { container } = render(<App />);
    act(() => useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Good' } })));
    await autosaveFlushed();
    const savedBefore = stored(ESTIMATE);
    expect(JSON.parse(savedBefore!).meta.name).toBe('Good');
    const before = useStore.getState();
    expect(container.querySelector('[data-banner="error"]')).toBeNull();

    // Passes TypeScript only by force; the engine throws iterating the rollouts.
    act(() => before.update((e) => ({ ...e, meta: { ...e.meta, name: 'Bad' }, rollouts: null as never })));

    const after = useStore.getState();
    expect(after.estimate).toBe(before.estimate);
    expect(after.result).toBe(before.result);
    expect(after.config).toBe(before.config);
    const notice = container.querySelector('[data-banner="error"]') as HTMLElement;
    expect(notice.textContent).toContain('could not be calculated, so it was not applied');
    expect(notice.textContent).toContain('The values on screen are unchanged');
    expect((container.querySelector('input.estimate-name') as HTMLInputElement).value).toBe('Good');

    await autosaveFlushed();
    expect(stored(ESTIMATE)).toBe(savedBefore);

    const dismiss = within(notice).getByRole('button', { name: 'Dismiss' });
    expect(dismiss.getAttribute('title')).toBeTruthy();
    fireEvent.click(dismiss);
    expect(container.querySelector('[data-banner="error"]')).toBeNull();
    expect(useStore.getState().error).toBeNull();
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('does not let a failed edit cancel the pending save of the edit before it', async () => {
    act(() => useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Typed' } })));
    act(() => useStore.getState().update((e) => ({ ...e, rollouts: null as never })));
    await autosaveFlushed();
    expect(JSON.parse(stored(ESTIMATE)!).meta.name).toBe('Typed');
  });

  it('leaves an exception from the edit itself to the caller (Open JSON reports those)', () => {
    const before = useStore.getState();
    expect(() =>
      before.update(() => {
        throw new Error('not an estimate file');
      }),
    ).toThrow('not an estimate file');
    expect(useStore.getState().estimate).toBe(before.estimate);
    expect(useStore.getState().error).toBeNull();
  });
});

describe('error boundary (jsdom)', () => {
  function Bomb(): never {
    throw new Error('render blew up');
  }

  it('shows the recovery screen with the saved data instead of a blank page', async () => {
    const estimateRaw = '{"this":"is whatever was autosaved"}';
    const overridesRaw = '{"and":"the customizations"}';
    window.localStorage.setItem(ESTIMATE, estimateRaw);
    window.localStorage.setItem(OVERRIDES, overridesRaw);
    window.localStorage.setItem(REJECTED, 'an earlier estimate, set aside');
    // React reports the caught error on console.error; that is the expected path here.
    consoleError.mockImplementation(() => {});
    const reload = vi.fn();

    const { container } = render(
      <ErrorBoundary reload={reload}>
        <Bomb />
      </ErrorBoundary>,
    );
    consoleError.mockReset();

    const screen = container.querySelector('.recovery') as HTMLElement;
    expect(screen).not.toBeNull();
    expect(screen.textContent).toContain('ran into a problem');
    expect(screen.textContent).toContain('render blew up');
    expect(screen.textContent).toContain('Nothing has been deleted');
    for (const button of screen.querySelectorAll('button')) {
      expect(button.getAttribute('title'), button.textContent ?? '').toBeTruthy();
    }
    const button = (name: string) => within(screen).getByRole('button', { name });

    // Raw downloads: handed back as stored, parsed by nobody.
    fireEvent.click(button('Download my estimate'));
    fireEvent.click(button('Download my customizations'));
    fireEvent.click(button('Download the estimate that could not be opened'));
    const files = await Promise.all(capture.downloads);
    expect(files.map((f) => f.text)).toEqual([
      estimateRaw,
      overridesRaw,
      'an earlier estimate, set aside',
    ]);
    expect(files[0].filename).toMatch(/\.estimate\.json$/);
    expect(files[1].filename).toMatch(/^config-overrides .*\.json$/);
    expect(stored(ESTIMATE)).toBe(estimateRaw);
    expect(stored(OVERRIDES)).toBe(overridesRaw);

    fireEvent.click(button('Reload'));
    expect(reload).toHaveBeenCalledTimes(1);

    // Each reset asks first and removes only what it names.
    confirmAnswer.mockReturnValue(false);
    fireEvent.click(button('Discard customizations and reload'));
    fireEvent.click(button('Start a new estimate and reload'));
    expect(stored(OVERRIDES)).toBe(overridesRaw);
    expect(stored(ESTIMATE)).toBe(estimateRaw);
    expect(reload).toHaveBeenCalledTimes(1);

    confirmAnswer.mockReturnValue(true);
    fireEvent.click(button('Discard customizations and reload'));
    expect(stored(OVERRIDES)).toBeNull();
    expect(stored(ESTIMATE)).toBe(estimateRaw);
    expect(reload).toHaveBeenCalledTimes(2);

    fireEvent.click(button('Start a new estimate and reload'));
    expect(stored(ESTIMATE)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(3);
    // A copy set aside earlier is not what stops the app; it is left for its banner.
    expect(stored(REJECTED)).toBe('an earlier estimate, set aside');
  });

  it('disables a download when there is nothing saved to hand back', () => {
    window.localStorage.clear();
    consoleError.mockImplementation(() => {});
    const { container } = render(
      <ErrorBoundary reload={() => {}}>
        <Bomb />
      </ErrorBoundary>,
    );
    consoleError.mockReset();
    const screen = container.querySelector('.recovery') as HTMLElement;
    for (const name of ['Download my estimate', 'Download my customizations']) {
      const button = within(screen).getByRole('button', { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('title')).toContain('saved in this browser');
    }
  });

  it('renders its children untouched when nothing throws', () => {
    const { container } = render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>,
    );
    expect(container.textContent).toBe('fine');
    expect(container.querySelector('.recovery')).toBeNull();
  });
});

describe('Open JSON asks before replacing the estimate (jsdom)', () => {
  const openJson = (container: HTMLElement) => {
    const header = container.querySelector('header.app-header') as HTMLElement;
    const button = within(header).getByRole('button', { name: 'Open JSON' });
    return { button, fileInput: button.nextElementSibling as HTMLInputElement };
  };

  it('declined: no file picker, nothing changed', () => {
    const { container } = render(<App />);
    act(() => useStore.getState().update((e) => ({ ...e, meta: { ...e.meta, name: 'Unsaved work' } })));
    const before = useStore.getState().estimate;
    const { button, fileInput } = openJson(container);
    const picker = vi.spyOn(fileInput, 'click').mockImplementation(() => {});

    confirmAnswer.mockReturnValue(false);
    fireEvent.click(button);

    expect(confirmAnswer).toHaveBeenCalledTimes(1);
    const message = String(confirmAnswer.mock.calls[0][0]);
    expect(message).toContain('replaces the values currently in the estimator');
    expect(message).toContain('lost unless you have saved them with Save JSON');
    expect(picker).not.toHaveBeenCalled();
    expect(useStore.getState().estimate).toBe(before);
    expect(button.getAttribute('title')).toContain('confirm');
    expect(consoleError.mock.calls).toEqual([]);
  });

  it('accepted: the picker opens and the chosen file replaces the estimate', async () => {
    const { container } = render(<App />);
    const { button, fileInput } = openJson(container);
    const picker = vi.spyOn(fileInput, 'click').mockImplementation(() => {});

    fireEvent.click(button);
    expect(confirmAnswer).toHaveBeenCalledTimes(1);
    expect(picker).toHaveBeenCalledTimes(1);

    const opened = JSON.parse(fixtureText) as { meta: { name: string; catalogVersion: string } };
    pickFile(fileInput, fixtureText);
    await waitFor(() => expect(useStore.getState().estimate.meta.name).toBe(opened.meta.name));
    expect(useStore.getState().estimate.meta.catalogVersion).toBe(opened.meta.catalogVersion);
    // One confirmation per open, asked before the picker and not again after it.
    expect(confirmAnswer).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls).toEqual([]);
  });
});
