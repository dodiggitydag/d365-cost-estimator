import { z } from 'zod';
import type { Estimate } from '../engine/types';
import { effectiveConfig, type ConfigOverrides } from './config';
import { migrateStandardItems } from './estimate';
import { configOverridesSchema, estimateSchema } from './schemas';

/**
 * Every localStorage key the app uses. The two `setAside` slots hold the raw text
 * of saved data this build could not use, with the reason beside it, so a failed
 * load never ends with the user's work overwritten or silently ignored. The inline
 * recovery script in `src/ui/boot-fallback.html` names the same keys by hand (it
 * must run when this bundle does not); a test keeps the two lists in step.
 */
export const STORAGE_KEYS = {
  estimate: 'd365-estimator.estimate',
  overrides: 'd365-estimator.config-overrides',
  rejectedEstimate: 'd365-estimator.estimate.rejected',
  rejectedEstimateReason: 'd365-estimator.estimate.rejected.reason',
  quarantinedOverrides: 'd365-estimator.config-overrides.quarantined',
  quarantinedOverridesReason: 'd365-estimator.config-overrides.quarantined.reason',
} as const;

// localStorage works on file:// in Chrome/Edge; JSON export is the durable save.
function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable — export/import still works */
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** The newest `schemaVersion` this build reads, taken from the schema itself. */
const SUPPORTED_SCHEMA_VERSION = Math.max(...estimateSchema.shape.schemaVersion.values);

/**
 * A file from a later build. Told apart from an ordinary schema failure because the
 * fix is different: nothing is wrong with the file, the user needs the newer tool.
 */
export class NewerVersionError extends Error {
  constructor(readonly found: number) {
    super(
      `This estimate was saved by a newer version of the estimator (file format ${found}; ` +
        `this version reads up to format ${SUPPORTED_SCHEMA_VERSION}). Open it with that newer version.`,
    );
    this.name = 'NewerVersionError';
  }
}

/**
 * An error as a sentence a user can act on. `String(err)` on a zod error is a JSON
 * dump of every issue; this keeps the field path and message of the first few.
 */
export function explainError(err: unknown): string {
  if (err instanceof z.ZodError) {
    const shown = err.issues.slice(0, 5).map((issue) => {
      const where = issue.path.length > 0 ? issue.path.join('.') : 'top level';
      return `${where}: ${issue.message}`;
    });
    const more = err.issues.length - shown.length;
    if (more > 0) shown.push(`…and ${more} more`);
    return shown.join('\n');
  }
  if (err instanceof SyntaxError) return `Not valid JSON (${err.message}).`;
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * Validate and upgrade a saved estimate. The one-time conversions read prices, and
 * they have to read the ones the file was saved with: its pinned catalog under the
 * user's overrides, not whatever is on screen when the file is opened.
 */
function readEstimate(text: string, overrides: ConfigOverrides | null): Estimate {
  const data: unknown = JSON.parse(text);
  const version = (data as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version === 'number' && version > SUPPORTED_SCHEMA_VERSION) {
    throw new NewerVersionError(version);
  }
  const estimate = estimateSchema.parse(data) as Estimate;
  return migrateStandardItems(
    estimate,
    effectiveConfig(overrides, estimate.meta.catalogVersion),
  );
}

/** Why an autosaved estimate could not be opened, for the banner that says so. */
function whyEstimateUnreadable(err: unknown): string {
  if (err instanceof NewerVersionError) {
    return (
      `It was saved by a newer version of the estimator (file format ${err.found}; this ` +
      `version reads up to format ${SUPPORTED_SCHEMA_VERSION}). Download it and open it with that newer version.`
    );
  }
  if (err instanceof SyntaxError) {
    return 'The saved text is not valid JSON, so it may be damaged or cut off.';
  }
  if (err instanceof z.ZodError) {
    return `It does not match the estimate format this version reads:\n${explainError(err)}`;
  }
  return `It could not be read: ${explainError(err)}`;
}

export type SavedEstimate =
  | { status: 'none' }
  | { status: 'ok'; estimate: Estimate; raw: string }
  /** Something is saved but this build cannot open it. `raw` is the text as stored. */
  | { status: 'rejected'; raw: string; reason: string };

/**
 * The autosaved estimate, or why there is none to show. Callers that get `rejected`
 * must keep `raw` (see `setAside`) before anything writes the autosave slot again.
 */
export function readSavedEstimate(overrides: ConfigOverrides | null = null): SavedEstimate {
  const raw = safeGet(STORAGE_KEYS.estimate);
  if (!raw) return { status: 'none' };
  try {
    return { status: 'ok', estimate: readEstimate(raw, overrides), raw };
  } catch (err) {
    return { status: 'rejected', raw, reason: whyEstimateUnreadable(err) };
  }
}

export function loadSavedEstimate(overrides: ConfigOverrides | null = null): Estimate | null {
  const saved = readSavedEstimate(overrides);
  return saved.status === 'ok' ? saved.estimate : null;
}

export function saveEstimate(estimate: Estimate): void {
  safeSet(STORAGE_KEYS.estimate, JSON.stringify(estimate));
}

export type SavedOverrides =
  | { status: 'none' }
  | { status: 'ok'; overrides: ConfigOverrides; raw: string }
  | { status: 'invalid'; raw: string; reason: string };

/** The saved config overrides, or why the saved text does not pass the schema. */
export function readSavedOverrides(): SavedOverrides {
  const raw = safeGet(STORAGE_KEYS.overrides);
  if (!raw) return { status: 'none' };
  try {
    return {
      status: 'ok',
      overrides: configOverridesSchema.parse(JSON.parse(raw)) as ConfigOverrides,
      raw,
    };
  } catch (err) {
    const reason =
      err instanceof SyntaxError
        ? 'The saved text is not valid JSON, so it may be damaged or cut off.'
        : `They do not match the settings format this version reads:\n${explainError(err)}`;
    return { status: 'invalid', raw, reason };
  }
}

export function loadSavedOverrides(): ConfigOverrides | null {
  const saved = readSavedOverrides();
  return saved.status === 'ok' ? saved.overrides : null;
}

export function saveOverrides(overrides: ConfigOverrides | null): void {
  if (!overrides) {
    safeRemove(STORAGE_KEYS.overrides);
    return;
  }
  safeSet(STORAGE_KEYS.overrides, JSON.stringify(overrides));
}

// ---------------------------------------------------------------------------
// Saved data this build could not use, kept until the user has dealt with it
// ---------------------------------------------------------------------------

/** `estimate`: an autosave that would not open. `overrides`: customizations that would not apply. */
export type SetAsideKind = 'estimate' | 'overrides';

export interface SetAside {
  /** Exactly what was in storage: the download hands back this text, unparsed. */
  raw: string;
  /** First line is the summary; any further lines are the individual problems. */
  reason: string;
}

const SET_ASIDE_KEYS: Record<SetAsideKind, { live: string; raw: string; reason: string }> = {
  estimate: {
    live: STORAGE_KEYS.estimate,
    raw: STORAGE_KEYS.rejectedEstimate,
    reason: STORAGE_KEYS.rejectedEstimateReason,
  },
  overrides: {
    live: STORAGE_KEYS.overrides,
    raw: STORAGE_KEYS.quarantinedOverrides,
    reason: STORAGE_KEYS.quarantinedOverridesReason,
  },
};

/**
 * Keep the raw text of saved data that could not be used.
 *
 * Overrides are moved: left in place they would be re-read, and fail, on every
 * load. An estimate is copied and its autosave slot left alone, so a session that
 * changes nothing leaves storage exactly as it found it (the slot is next written
 * by the first edit, by which time the copy exists). Each kind has one slot: a
 * second failure before the first is dealt with replaces it.
 */
export function setAside(kind: SetAsideKind, raw: string, reason: string): SetAside {
  const keys = SET_ASIDE_KEYS[kind];
  safeSet(keys.raw, raw);
  safeSet(keys.reason, reason);
  // Only drop the original once the copy is known to be there (a full or blocked
  // storage would otherwise turn "moved" into "deleted").
  if (kind === 'overrides' && safeGet(keys.raw) === raw) safeRemove(keys.live);
  return { raw, reason };
}

export function readSetAside(kind: SetAsideKind): SetAside | null {
  const keys = SET_ASIDE_KEYS[kind];
  const raw = safeGet(keys.raw);
  if (raw === null) return null;
  return { raw, reason: safeGet(keys.reason) ?? 'The reason was not recorded.' };
}

/**
 * Delete a set-aside copy for good. If the live slot still holds the very same text
 * (an unreadable autosave nobody has edited over), it goes too: it would only be
 * rejected and set aside again on the next load.
 */
export function discardSetAside(kind: SetAsideKind): void {
  const keys = SET_ASIDE_KEYS[kind];
  const raw = safeGet(keys.raw);
  if (raw !== null && safeGet(keys.live) === raw) safeRemove(keys.live);
  safeRemove(keys.raw);
  safeRemove(keys.reason);
}

export interface SavedItem {
  kind: SetAsideKind;
  /** True for a set-aside copy, false for the live slot. */
  setAside: boolean;
  /** What a download button for it is called. */
  label: string;
  filename: string;
  raw: string;
}

/**
 * Everything of the user's that is in storage, as raw text. For the recovery
 * screen, which has to offer the data back without parsing it: by the time that
 * screen shows, parsing or computing is what failed.
 */
export function savedItems(date = isoDateStamp()): SavedItem[] {
  const candidates: Omit<SavedItem, 'raw'>[] = [
    {
      kind: 'estimate',
      setAside: false,
      label: 'the autosaved estimate',
      filename: `autosaved ${date}.estimate.json`,
    },
    {
      kind: 'estimate',
      setAside: true,
      label: 'the estimate that could not be opened',
      filename: `not-opened ${date}.estimate.json`,
    },
    {
      kind: 'overrides',
      setAside: false,
      label: 'my customizations',
      filename: `config-overrides ${date}.json`,
    },
    {
      kind: 'overrides',
      setAside: true,
      label: 'the customizations that could not be used',
      filename: `config-overrides not-applied ${date}.json`,
    },
  ];
  return candidates.flatMap((item) => {
    const keys = SET_ASIDE_KEYS[item.kind];
    const raw = safeGet(item.setAside ? keys.raw : keys.live);
    return raw === null ? [] : [{ ...item, raw }];
  });
}

/**
 * Remove the saved data the app loads on start, for one kind. A set-aside copy is
 * left where it is: it is never loaded, so it cannot be what stops the app, and
 * its banner still offers it after the reload.
 */
export function clearSaved(kind: SetAsideKind): void {
  safeRemove(SET_ASIDE_KEYS[kind].live);
}

export function parseEstimateJson(
  text: string,
  overrides: ConfigOverrides | null = null,
): Estimate {
  return readEstimate(text, overrides);
}

export function parseOverridesJson(text: string): ConfigOverrides {
  return configOverridesSchema.parse(JSON.parse(text)) as ConfigOverrides;
}

/** Today as YYYY-MM-DD in the user's local timezone, for export filenames. */
export function isoDateStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  triggerDownload(filename, blob);
}

/** Download text exactly as stored. Not re-serialized: it may not even be JSON. */
export function downloadRaw(filename: string, raw: string): void {
  triggerDownload(filename, new Blob([raw], { type: 'application/json' }));
}

export function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
