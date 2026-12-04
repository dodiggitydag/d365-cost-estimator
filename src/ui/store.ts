import { create } from 'zustand';
import type { Estimate } from '../engine/types';
import { computeEstimate } from '../engine';
import type { EstimateResult, EstimatorConfig } from '../engine/types';
import { catalogPin } from '../model/catalogs';
import { effectiveConfig, type ConfigOverrides } from '../model/config';
import { overridesProblems, type ConfigCheckOptions } from '../model/configCheck';
import { newEstimate } from '../model/estimate';
import {
  discardSetAside,
  explainError,
  readSavedEstimate,
  readSavedOverrides,
  readSetAside,
  saveEstimate,
  saveOverrides,
  setAside,
  type SetAside,
  type SetAsideKind,
} from '../model/persistence';

export interface ExplainTarget {
  /**
   * What was clicked. 'cell' selects one environment's lines (tenant-level lines when
   * `envInstanceId` is null); 'total' is a figure across all categories. The fields
   * below narrow the lines further.
   */
  kind: 'month' | 'cell' | 'category' | 'total';
  month?: number;
  /**
   * Inclusive month range, for a figure that spans several months (a year bucket).
   * Unset on both sides = the whole horizon.
   */
  fromMonth?: number;
  toMonth?: number;
  category?: string;
  envInstanceId?: string | null;
  title: string;
}

interface Store {
  estimate: Estimate;
  overrides: ConfigOverrides | null;
  config: EstimatorConfig;
  result: EstimateResult;
  explain: ExplainTarget | null;
  /**
   * Saved data this build could not use, kept as raw text until the user downloads
   * or discards it: customizations that would not apply (the app runs on the bundled
   * defaults instead) and an autosaved estimate that would not open (a new one was
   * started instead).
   */
  quarantinedOverrides: SetAside | null;
  rejectedEstimate: SetAside | null;
  /** Why the last change was not applied; shown until dismissed. */
  error: string | null;
  /**
   * Apply `fn` to the estimate. If the result cannot be computed, nothing changes
   * (and nothing is autosaved) and `error` says why. An exception thrown by `fn`
   * itself is the caller's: Open JSON relies on it to report an unreadable file.
   */
  update: (fn: (e: Estimate) => Estimate) => void;
  /**
   * Replace the config overrides. Throws, changing and saving nothing, when they
   * reference something that does not exist or the estimate cannot be computed
   * with them; the message is written for the Settings UI to show.
   */
  setOverrides: (o: ConfigOverrides | null) => void;
  setExplain: (t: ExplainTarget | null) => void;
  reset: () => void;
  /** Delete a set-aside copy for good and drop its banner. */
  discardSetAside: (kind: SetAsideKind) => void;
  dismissError: () => void;
}

// Autosave is debounced: a synchronous JSON.stringify + localStorage write per
// keystroke or drag-paint mousemove is the main source of input lag.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave(estimate: Estimate): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveEstimate(estimate), 300);
}

/** Overrides that cannot be used, with the sentences that say why. */
export class ConfigProblemsError extends Error {
  constructor(readonly problems: string[]) {
    super(
      'These settings refer to things that do not exist, so nothing was changed:\n' +
        `${problems.join('\n')}\n` +
        'Correct the id, or add the missing entry to its own section first.',
    );
    this.name = 'ConfigProblemsError';
  }
}

/**
 * The config for an estimate under these overrides, refused when a cross-reference
 * dangles. Every path that adopts overrides goes through here, so there is no way
 * to make active (or save) a config the engine would throw on.
 */
function checkedConfig(
  overrides: ConfigOverrides | null,
  pinnedVersion?: string | null,
  options: ConfigCheckOptions = {},
): EstimatorConfig {
  const problems = overridesProblems(overrides, pinnedVersion, options);
  if (problems.length > 0) throw new ConfigProblemsError(problems);
  return effectiveConfig(overrides, pinnedVersion);
}

interface Started {
  estimate: Estimate;
  config: EstimatorConfig;
  result: EstimateResult;
}

interface StartAttempt {
  overrides: ConfigOverrides | null;
  /** The autosaved estimate, as opposed to a new one. */
  useSaved: boolean;
}

/** Config and first result for one combination; throws if either cannot be produced. */
function start({ overrides, useSaved }: StartAttempt): Started {
  // Read per attempt: the one-time conversions on load price from the config in effect.
  const saved = useSaved ? readSavedEstimate(overrides) : null;
  // Startup refuses only what the engine would throw on. Customizations that were
  // saved by an earlier build and still run are not set aside over a reference the
  // engine merely ignores (a rule for a removed environment type); that stricter
  // check is for new changes, in setOverrides.
  const lenient = { blockingOnly: true };
  const estimate =
    saved?.status === 'ok'
      ? saved.estimate
      : newEstimate(checkedConfig(overrides, undefined, lenient));
  // An autosaved estimate stays on the catalog it was saved with, like an opened file.
  const config = checkedConfig(overrides, estimate.meta.catalogVersion, lenient);
  return { estimate, config, result: computeEstimate(estimate, config) };
}

function whyOverridesUnusable(err: unknown): string {
  return err instanceof ConfigProblemsError
    ? `They refer to things that do not exist:\n${err.problems.join('\n')}`
    : `The estimate could not be calculated with them: ${explainError(err)}`;
}

/**
 * Work out what to start on from whatever is in storage.
 *
 * Saved data is the one input this module cannot trust: it may come from another
 * version of the tool, or be hand-edited. An override that passes its schema can
 * still name a price that does not exist, and the engine throws on the lookup. That
 * used to happen right here at module load, on every reload, so the page never
 * mounted. Now each combination is tried in turn, and whatever cannot be used is
 * set aside as raw text (never deleted) for a banner to offer back:
 *
 *   1. saved overrides + saved estimate: the normal case;
 *   2. bundled defaults + saved estimate: the overrides were the problem;
 *   3. saved overrides + a new estimate: the estimate was the problem;
 *   4. bundled defaults + a new estimate: both were.
 */
function boot(): Started & Pick<Store, 'overrides' | 'quarantinedOverrides' | 'rejectedEstimate'> {
  const stored = readSavedOverrides();
  const savedOverrides = stored.status === 'ok' ? stored.overrides : null;
  const autosave = readSavedEstimate(savedOverrides);
  // Copied aside before anything below can start a new estimate over it.
  let rejected =
    autosave.status === 'rejected' ? setAside('estimate', autosave.raw, autosave.reason) : null;

  const plan: StartAttempt[] = [];
  for (const useSaved of autosave.status === 'ok' ? [true, false] : [false]) {
    for (const overrides of savedOverrides ? [savedOverrides, null] : [null]) {
      plan.push({ overrides, useSaved });
    }
  }

  const failures: (StartAttempt & { err: unknown })[] = [];
  let started: Started | undefined;
  let used: StartAttempt | undefined;
  for (const step of plan) {
    try {
      started = start(step);
      used = step;
      break;
    } catch (err) {
      failures.push({ ...step, err });
    }
  }
  // Bundled defaults and a blank estimate failed: the build itself is broken, and
  // src/main.tsx shows the recovery screen in place of the app.
  if (!started || !used) throw failures.at(-1)?.err;

  let quarantined: SetAside | null = null;
  if (stored.status === 'invalid') {
    quarantined = setAside('overrides', stored.raw, stored.reason);
  } else if (stored.status === 'ok' && !used.overrides) {
    // The last failure is the one that isolates them best: with a new estimate
    // when the saved one was tried and failed too.
    const failure = failures.filter((f) => f.overrides).at(-1);
    quarantined = setAside('overrides', stored.raw, whyOverridesUnusable(failure?.err));
  }
  if (autosave.status === 'ok' && !used.useSaved) {
    // Passed the schema, but cannot be calculated even on the bundled defaults.
    const failure = failures.find((f) => f.useSaved && !f.overrides);
    rejected = setAside(
      'estimate',
      autosave.raw,
      `It could not be calculated: ${explainError(failure?.err)}`,
    );
  }

  return {
    ...started,
    overrides: used.overrides,
    // What was set aside just now is taken from memory, so the banner shows even if
    // storage refused the copy. Otherwise read storage: a copy left by an earlier
    // session keeps its banner until the user deals with it.
    quarantinedOverrides: quarantined ?? readSetAside('overrides'),
    rejectedEstimate: rejected ?? readSetAside('estimate'),
  };
}

/**
 * The config for `next`, reusing `current` (built for `previous`) unless the pinned
 * catalog resolves to a different bundled one. Compared after resolution, so naming
 * a catalog this build does not carry — which prices on the latest — is no change.
 */
function configFor(
  next: Estimate,
  previous: Estimate,
  current: EstimatorConfig,
  overrides: ConfigOverrides | null,
): EstimatorConfig {
  const version = catalogPin(next.meta.catalogVersion).version;
  return version === catalogPin(previous.meta.catalogVersion).version
    ? current
    : effectiveConfig(overrides, next.meta.catalogVersion);
}

export const useStore = create<Store>((set, get) => ({
  ...boot(),
  explain: null,
  error: null,
  update: (fn) => {
    const prev = get();
    const estimate = fn(prev.estimate);
    let config: EstimatorConfig;
    let result: EstimateResult;
    try {
      // config depends on the estimate only through its pinned catalog, which an
      // ordinary edit never touches (Open JSON and Reprice do). Keeping its identity
      // stable otherwise avoids re-rendering every config subscriber (e.g. the
      // Settings editors) on each keystroke.
      config = configFor(estimate, prev.estimate, prev.config, prev.overrides);
      result = computeEstimate(estimate, config);
    } catch (err) {
      // Computed before anything is committed: an estimate the engine cannot price
      // must not replace the one on screen, and must not reach the autosave, where
      // it would fail again on the next load.
      set({
        error: `That change could not be calculated, so it was not applied. ${explainError(err)}`,
      });
      return;
    }
    scheduleSave(estimate);
    set({ estimate, config, result });
  },
  setOverrides: (overrides) => {
    const { estimate } = get();
    const config = checkedConfig(overrides, estimate.meta.catalogVersion);
    let result: EstimateResult;
    try {
      result = computeEstimate(estimate, config);
    } catch (err) {
      throw new Error(
        `The estimate could not be calculated with these settings: ${explainError(err)}`,
      );
    }
    // Saved last: once an override is in storage it is loaded on every start.
    saveOverrides(overrides);
    set({ overrides, config, result });
  },
  setExplain: (explain) => set({ explain }),
  reset: () => {
    const prev = get();
    let estimate: Estimate;
    let config: EstimatorConfig;
    let result: EstimateResult;
    try {
      // A new estimate is priced on the latest catalog, whatever the one it replaces
      // was pinned to; seed it from that config, not the one on screen.
      estimate = newEstimate(effectiveConfig(prev.overrides));
      config = configFor(estimate, prev.estimate, prev.config, prev.overrides);
      result = computeEstimate(estimate, config);
    } catch (err) {
      set({ error: `A new estimate could not be started. ${explainError(err)}` });
      return;
    }
    // A pending debounced save of the estimate being replaced must not land after it.
    clearTimeout(saveTimer);
    saveEstimate(estimate);
    set({ estimate, config, result, explain: null });
  },
  discardSetAside: (kind) => {
    discardSetAside(kind);
    set(kind === 'overrides' ? { quarantinedOverrides: null } : { rejectedEstimate: null });
  },
  dismissError: () => set({ error: null }),
}));
