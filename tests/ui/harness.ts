import { vi } from 'vitest';

// Shared by the recovery suites, which each need to start the app several times
// over a different localStorage. Mounting follows tests/ui/app-smoke.test.tsx.

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
const CHART_SIZE = { clientWidth: 900, clientHeight: 320 } as const;

/** jsdom does no layout; give Recharts an observer and a size (see app-smoke). */
export function stubLayout(): void {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  for (const [prop, value] of Object.entries(CHART_SIZE)) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
}

export function unstubLayout(): void {
  vi.unstubAllGlobals();
  for (const prop of Object.keys(CHART_SIZE)) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
}

/**
 * Start the app the way a page load does: storage first, then a fresh copy of every
 * app module, because src/ui/store.ts reads localStorage as it is imported.
 */
export async function startApp(storage: Record<string, string> = {}) {
  window.localStorage.clear();
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
  return reloadApp();
}

/** A reload: fresh modules over whatever is in storage now. */
export async function reloadApp() {
  vi.resetModules();
  const { App } = await import('../../src/ui/App');
  const { useStore } = await import('../../src/ui/store');
  return { App, useStore };
}

export interface Download {
  filename: string;
  text: string;
}

/**
 * jsdom has no object URLs and would try to navigate on an anchor click. Record
 * what a download would have handed the user instead: the file name and the bytes.
 */
export function captureDownloads(): { downloads: Promise<Download>[]; restore: () => void } {
  const downloads: Promise<Download>[] = [];
  const blobs = new Map<string, Blob>();
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    const url = `blob:test-${blobs.size}`;
    blobs.set(url, blob as Blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.getAttribute('href') ?? '');
      if (blob) downloads.push(blobText(blob).then((text) => ({ filename: this.download, text })));
    });
  return {
    downloads,
    restore: () => {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
      click.mockRestore();
    },
  };
}

function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** Long enough for the store's debounced autosave (300 ms) to have written. */
export function autosaveFlushed(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 400));
}
