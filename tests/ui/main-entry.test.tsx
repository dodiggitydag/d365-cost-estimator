// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { stubLayout, unstubLayout } from './harness';

// src/main.tsx imports the app dynamically so that a failure while its modules load
// (the store reads saved data as it is imported) can be caught and shown. With a
// static import that failure took main.tsx down with it: nothing rendered at all.

vi.setConfig({ testTimeout: 90_000 });

/** What index.html gives main.tsx to mount into. */
function page(): void {
  document.body.innerHTML =
    '<div id="root"><div id="boot-fallback" hidden>static fallback</div></div>';
}

beforeAll(() => {
  stubLayout();
  // main.tsx renders outside act(), as it does in a browser; that is not under test.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.doUnmock('../../src/ui/App');
  document.body.innerHTML = '';
});

afterAll(() => {
  unstubLayout();
  vi.restoreAllMocks();
});

describe('src/main.tsx (jsdom)', () => {
  it('mounts the app in place of the static fallback', async () => {
    window.localStorage.clear();
    vi.resetModules();
    page();
    await import('../../src/main');
    // The whole app is imported behind that promise; allow for a cold module graph.
    await waitFor(() => expect(document.querySelector('header.app-header')).not.toBeNull(), {
      timeout: 60_000,
    });
    expect(document.getElementById('boot-fallback')).toBeNull();
    expect(document.querySelector('.recovery')).toBeNull();
  });

  it('shows the recovery screen when the app modules fail to load', async () => {
    window.localStorage.clear();
    window.localStorage.setItem('d365-estimator.estimate', 'whatever was saved');
    vi.resetModules();
    vi.doMock('../../src/ui/App', () => {
      throw new Error('a module threw while loading');
    });
    page();
    await import('../../src/main');

    await waitFor(() => expect(document.querySelector('.recovery')).not.toBeNull());
    const screen = document.querySelector('.recovery') as HTMLElement;
    expect(screen.textContent).toContain('ran into a problem');
    expect(document.querySelector('header.app-header')).toBeNull();
    expect(document.getElementById('boot-fallback')).toBeNull();
    // The saved data is on offer and untouched.
    const download = [...screen.querySelectorAll('button')].find(
      (b) => b.textContent === 'Download my estimate',
    ) as HTMLButtonElement;
    expect(download.disabled).toBe(false);
    expect(window.localStorage.getItem('d365-estimator.estimate')).toBe('whatever was saved');
  });
});
