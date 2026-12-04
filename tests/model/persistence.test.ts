// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/model/config';
import { newEstimate } from '../../src/model/estimate';
import {
  clearSaved,
  discardSetAside,
  explainError,
  loadSavedEstimate,
  loadSavedOverrides,
  NewerVersionError,
  parseEstimateJson,
  parseOverridesJson,
  readSavedEstimate,
  readSavedOverrides,
  readSetAside,
  savedItems,
  saveEstimate,
  setAside,
  STORAGE_KEYS,
} from '../../src/model/persistence';

// The storage layer under the recovery banners: reading says why it failed instead of
// returning a bare null, and data that could not be used is kept as raw text.

const store = window.localStorage;
const estimate = () => newEstimate(defaultConfig());

beforeEach(() => store.clear());

describe('reading the autosaved estimate', () => {
  it('reports nothing saved, a good estimate, and a rejected one differently', () => {
    expect(readSavedEstimate()).toEqual({ status: 'none' });

    saveEstimate(estimate());
    const ok = readSavedEstimate();
    expect(ok.status).toBe('ok');
    expect(loadSavedEstimate()).not.toBeNull();

    const raw = '{"schemaVersion":1}';
    store.setItem(STORAGE_KEYS.estimate, raw);
    const rejected = readSavedEstimate();
    expect(rejected).toMatchObject({ status: 'rejected', raw });
    // The old entry point keeps its contract for anything still calling it.
    expect(loadSavedEstimate()).toBeNull();
    // Reading never moves or deletes anything.
    expect(store.getItem(STORAGE_KEYS.estimate)).toBe(raw);
    expect(store.getItem(STORAGE_KEYS.rejectedEstimate)).toBeNull();
  });

  it('tells a newer file format apart from a damaged file, on Open JSON too', () => {
    const newer = JSON.stringify({ ...estimate(), schemaVersion: 3 });
    expect(() => parseEstimateJson(newer)).toThrow(NewerVersionError);
    expect(() => parseEstimateJson(newer)).toThrow(/newer version of the estimator \(file format 3/);
    // An older or equal number is never turned away by this check (CLAUDE.md).
    expect(() => parseEstimateJson(JSON.stringify(estimate()))).not.toThrow();
    expect(() => parseEstimateJson(JSON.stringify({ ...estimate(), schemaVersion: 0 }))).not.toThrow(
      NewerVersionError,
    );
  });
});

describe('reading the saved overrides', () => {
  it('reports why saved overrides do not pass the schema', () => {
    expect(readSavedOverrides()).toEqual({ status: 'none' });

    store.setItem(STORAGE_KEYS.overrides, '{"rules": 5}');
    const invalid = readSavedOverrides();
    expect(invalid.status).toBe('invalid');
    expect(invalid.status === 'invalid' && invalid.reason).toContain('rules:');
    expect(loadSavedOverrides()).toBeNull();

    store.setItem(STORAGE_KEYS.overrides, '{"rules": ');
    const broken = readSavedOverrides();
    expect(broken.status === 'invalid' && broken.reason).toContain('not valid JSON');
  });
});

describe('setting saved data aside', () => {
  it('moves overrides out of the slot that is loaded on start', () => {
    store.setItem(STORAGE_KEYS.overrides, 'RAW');
    expect(setAside('overrides', 'RAW', 'Because.\nFirst\nSecond')).toEqual({
      raw: 'RAW',
      reason: 'Because.\nFirst\nSecond',
    });
    expect(store.getItem(STORAGE_KEYS.overrides)).toBeNull();
    expect(store.getItem(STORAGE_KEYS.quarantinedOverrides)).toBe('RAW');
    expect(readSetAside('overrides')).toEqual({ raw: 'RAW', reason: 'Because.\nFirst\nSecond' });
  });

  it('copies an estimate and leaves the autosave slot alone', () => {
    store.setItem(STORAGE_KEYS.estimate, 'RAW');
    setAside('estimate', 'RAW', 'Because.');
    expect(store.getItem(STORAGE_KEYS.estimate)).toBe('RAW');
    expect(store.getItem(STORAGE_KEYS.rejectedEstimate)).toBe('RAW');
  });

  it('discards a copy, and the identical unreadable original with it', () => {
    store.setItem(STORAGE_KEYS.estimate, 'RAW');
    setAside('estimate', 'RAW', 'Because.');
    discardSetAside('estimate');
    expect(readSetAside('estimate')).toBeNull();
    expect(store.getItem(STORAGE_KEYS.rejectedEstimateReason)).toBeNull();
    expect(store.getItem(STORAGE_KEYS.estimate)).toBeNull();
  });

  it('discards a copy without touching an autosave written since', () => {
    setAside('estimate', 'OLD', 'Because.');
    store.setItem(STORAGE_KEYS.estimate, 'NEW WORK');
    discardSetAside('estimate');
    expect(store.getItem(STORAGE_KEYS.estimate)).toBe('NEW WORK');
  });

  it('lists what is saved as raw text, and clears only the slot loaded on start', () => {
    expect(savedItems()).toEqual([]);
    store.setItem(STORAGE_KEYS.estimate, 'E');
    store.setItem(STORAGE_KEYS.overrides, 'O');
    setAside('estimate', 'OLD', 'Because.');
    const items = savedItems('2026-12-01');
    expect(items.map((i) => [i.kind, i.setAside, i.raw])).toEqual([
      ['estimate', false, 'E'],
      ['estimate', true, 'OLD'],
      ['overrides', false, 'O'],
    ]);
    expect(items.map((i) => i.filename)).toEqual([
      'autosaved 2026-12-01.estimate.json',
      'not-opened 2026-12-01.estimate.json',
      'config-overrides 2026-12-01.json',
    ]);

    clearSaved('estimate');
    expect(store.getItem(STORAGE_KEYS.estimate)).toBeNull();
    expect(store.getItem(STORAGE_KEYS.rejectedEstimate)).toBe('OLD');
    expect(store.getItem(STORAGE_KEYS.overrides)).toBe('O');
  });
});

describe('explainError', () => {
  const caught = (fn: () => unknown): unknown => {
    try {
      fn();
    } catch (err) {
      return err;
    }
    throw new Error('expected a throw');
  };

  it('turns a schema failure into field: message lines, capped', () => {
    const text = explainError(caught(() => parseOverridesJson('{"rules": 5, "environments": 6}')));
    expect(text.split('\n')).toHaveLength(2);
    expect(text).toMatch(/^rules: /m);
    expect(text).toMatch(/^environments: /m);
    expect(text).not.toContain('"code"');

    const many = explainError(
      caught(() => parseOverridesJson(JSON.stringify({ rules: [1, 2, 3, 4, 5, 6, 7, 8] }))),
    );
    expect(many.split('\n')).toHaveLength(6);
    expect(many).toContain('…and 3 more');
  });

  it('names bad JSON as such and passes other messages through', () => {
    expect(explainError(caught(() => JSON.parse('{')))).toMatch(/^Not valid JSON \(/);
    expect(explainError(new Error('Unknown price id: x'))).toBe('Unknown price id: x');
    expect(explainError('plain')).toBe('plain');
  });
});
