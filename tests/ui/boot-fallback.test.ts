// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STORAGE_KEYS } from '../../src/model/persistence';

// src/ui/boot-fallback.html is what a user sees when the built estimator.html does
// not start at all, so it cannot share code with the app: its script is plain and
// its storage keys are written out by hand. This suite runs that script as written.
// tests/ui/production-build.test.ts checks that a build really contains it.

const root = join(__dirname, '..', '..');
const fragment = readFileSync(join(root, 'src', 'ui', 'boot-fallback.html'), 'utf-8');

interface FakeWindow {
  localStorage: Storage;
  location: { reload: ReturnType<typeof vi.fn> };
  addEventListener: ReturnType<typeof vi.fn>;
}

/**
 * Put the fragment in the page and run its script against a stand-in `window`
 * (jsdom's own location.reload cannot be observed or replaced).
 */
function mountFallback(confirmAnswer: boolean) {
  const host = document.createElement('div');
  host.id = 'boot-fallback';
  host.innerHTML = fragment;
  document.body.appendChild(host);
  const script = host.querySelector('script')!.textContent ?? '';

  const fakeWindow: FakeWindow = {
    localStorage: window.localStorage,
    location: { reload: vi.fn() },
    addEventListener: vi.fn(),
  };
  const confirm = vi.fn(() => confirmAnswer);
  const downloads: { file: string; blob: Blob }[] = [];
  const blobs = new Map<string, Blob>();
  const fakeUrl = {
    createObjectURL: (blob: Blob) => {
      const url = `blob:test-${blobs.size}`;
      blobs.set(url, blob);
      return url;
    },
    revokeObjectURL: () => {},
  };
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ file: this.download, blob: blobs.get(this.getAttribute('href') ?? '')! });
    });

  new Function('window', 'document', 'confirm', 'URL', script)(
    fakeWindow,
    document,
    confirm,
    fakeUrl,
  );
  return { host, fakeWindow, confirm, downloads, click };
}

function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

afterEach(() => {
  document.body.innerHTML = '';
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('production boot fallback (jsdom)', () => {
  it('names every storage key the app uses for saved data', () => {
    // The reason keys only annotate a copy; the four below are the user's data.
    for (const key of [
      STORAGE_KEYS.estimate,
      STORAGE_KEYS.overrides,
      STORAGE_KEYS.rejectedEstimate,
      STORAGE_KEYS.quarantinedOverrides,
    ]) {
      expect(fragment, key).toContain(`'${key}'`);
    }
    // And invents none: every key it mentions is one the app knows.
    const mentioned = fragment.match(/'d365-estimator\.[a-z.-]+'/g) ?? [];
    expect(mentioned.length).toBeGreaterThanOrEqual(4);
    const known = new Set<string>(Object.values(STORAGE_KEYS));
    for (const quoted of mentioned) expect(known.has(quoted.slice(1, -1)), quoted).toBe(true);
  });

  it('says the estimator failed to start, not that this is a development file', () => {
    expect(fragment).toContain('The estimator could not start');
    expect(fragment).toContain('Nothing has been deleted');
    expect(fragment).not.toContain('Development entry point');
    expect(fragment).not.toMatch(/npm run/);
  });

  it('offers a raw download for each thing that is saved, and only those', async () => {
    window.localStorage.setItem(STORAGE_KEYS.estimate, '{"an":"estimate"');
    window.localStorage.setItem(STORAGE_KEYS.quarantinedOverrides, 'not even json');
    const { host, downloads } = mountFallback(true);

    const labels = [...host.querySelectorAll('#boot-downloads button')].map((b) => b.textContent);
    expect(labels).toEqual([
      'Download my estimate',
      'Download the customizations that could not be used',
    ]);
    expect((host.querySelector('#boot-none') as HTMLElement).hidden).toBe(true);
    for (const button of host.querySelectorAll('button')) {
      expect(button.getAttribute('title'), button.textContent ?? '').toBeTruthy();
    }

    for (const button of host.querySelectorAll<HTMLButtonElement>('#boot-downloads button')) {
      button.click();
    }
    expect(downloads.map((d) => d.file)).toEqual([
      'autosaved.estimate.json',
      'config-overrides not-applied.json',
    ]);
    // Exactly as stored, including text that is not valid JSON.
    expect(await Promise.all(downloads.map((d) => blobText(d.blob)))).toEqual([
      '{"an":"estimate"',
      'not even json',
    ]);
    expect(window.localStorage.getItem(STORAGE_KEYS.estimate)).toBe('{"an":"estimate"');
  });

  it('says so when nothing is saved', () => {
    const { host } = mountFallback(true);
    expect(host.querySelectorAll('#boot-downloads button')).toHaveLength(0);
    expect((host.querySelector('#boot-none') as HTMLElement).hidden).toBe(false);
  });

  it('clears only what the button names, after asking, and reloads', () => {
    window.localStorage.setItem(STORAGE_KEYS.estimate, 'E');
    window.localStorage.setItem(STORAGE_KEYS.overrides, 'O');
    window.localStorage.setItem(STORAGE_KEYS.rejectedEstimate, 'R');

    const declined = mountFallback(false);
    (declined.host.querySelector('#boot-discard-customizations') as HTMLButtonElement).click();
    (declined.host.querySelector('#boot-new-estimate') as HTMLButtonElement).click();
    expect(declined.confirm).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(STORAGE_KEYS.overrides)).toBe('O');
    expect(window.localStorage.getItem(STORAGE_KEYS.estimate)).toBe('E');
    expect(declined.fakeWindow.location.reload).not.toHaveBeenCalled();
    document.body.innerHTML = '';

    const { host, fakeWindow } = mountFallback(true);
    (host.querySelector('#boot-discard-customizations') as HTMLButtonElement).click();
    expect(window.localStorage.getItem(STORAGE_KEYS.overrides)).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.estimate)).toBe('E');
    expect(fakeWindow.location.reload).toHaveBeenCalledTimes(1);

    (host.querySelector('#boot-new-estimate') as HTMLButtonElement).click();
    expect(window.localStorage.getItem(STORAGE_KEYS.estimate)).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.rejectedEstimate)).toBe('R');
    expect(fakeWindow.location.reload).toHaveBeenCalledTimes(2);

    (host.querySelector('#boot-reload') as HTMLButtonElement).click();
    expect(fakeWindow.location.reload).toHaveBeenCalledTimes(3);
  });

  it('shows what the browser reported when the bundle throws', () => {
    const { host, fakeWindow } = mountFallback(true);
    const [type, listener] = fakeWindow.addEventListener.mock.calls[0] as [
      string,
      (event: { message: string }) => void,
    ];
    expect(type).toBe('error');
    const shown = host.querySelector('#boot-error') as HTMLElement;
    expect(shown.hidden).toBe(true);
    listener({ message: 'Uncaught Error: Unknown price id: nope' });
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toContain('Unknown price id: nope');
  });
});

describe('index.html (the dev entry file)', () => {
  const indexHtml = readFileSync(join(root, 'index.html'), 'utf-8');

  it('keeps its own message, between the markers the build replaces', () => {
    const start = indexHtml.indexOf('<!-- boot-fallback:start -->');
    const end = indexHtml.indexOf('<!-- boot-fallback:end -->');
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const dev = indexHtml.slice(start, end);
    expect(dev).toContain('Development entry point');
    expect(dev).toContain('npm run dev');
    expect(dev).not.toContain('could not start');
    // Each marker once: a second copy (say, quoted in a comment) would move the cut.
    expect(indexHtml.split('<!-- boot-fallback:start -->')).toHaveLength(2);
    expect(indexHtml.split('<!-- boot-fallback:end -->')).toHaveLength(2);
  });
});
