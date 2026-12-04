import { useState } from 'react';
import {
  clearSaved,
  downloadRaw,
  explainError,
  savedItems,
  type SetAsideKind,
} from '../model/persistence';

const KIND_BUTTONS: { kind: SetAsideKind; label: string; none: string }[] = [
  {
    kind: 'estimate',
    label: 'Download my estimate',
    none: 'No estimate is saved in this browser',
  },
  {
    kind: 'overrides',
    label: 'Download my customizations',
    none: 'No customizations are saved in this browser',
  },
];

/**
 * What the user sees when the app cannot render at all: the error, their saved data
 * as files, and the two resets that get them going again. It replaces a blank page.
 *
 * Deliberately independent of the store and of every other component: one of them
 * is what just failed. It only reads raw text from storage and never parses it.
 */
export function RecoveryScreen({
  error,
  reload = () => window.location.reload(),
}: {
  error: unknown;
  /** Injected so tests can observe it; a real reload is not possible under jsdom. */
  reload?: () => void;
}) {
  // Read once: the buttons below must keep offering the data they showed.
  const [items] = useState(() => savedItems());

  return (
    <div className="recovery" role="alert">
      <h1>The estimator ran into a problem and could not continue</h1>
      <p>
        Nothing has been deleted. Your estimate and your customizations are still saved in
        this browser, and you can download them below before trying anything else.
      </p>
      <p className="recovery-error">{explainError(error)}</p>

      <h2>1. Keep a copy of your work</h2>
      <div className="row">
        {KIND_BUTTONS.map(({ kind, label, none }) => {
          const live = items.find((i) => i.kind === kind && !i.setAside);
          return (
            <button
              key={kind}
              disabled={!live}
              title={
                live
                  ? `Save ${live.label} exactly as it is stored, as a JSON file. Nothing is changed.`
                  : none
              }
              onClick={() => live && downloadRaw(live.filename, live.raw)}
            >
              {label}
            </button>
          );
        })}
        {items
          .filter((i) => i.setAside)
          .map((item) => (
            <button
              key={`${item.kind}-set-aside`}
              title={`Save ${item.label} exactly as it is stored, as a JSON file. Nothing is changed.`}
              onClick={() => downloadRaw(item.filename, item.raw)}
            >
              Download {item.label}
            </button>
          ))}
      </div>

      <h2>2. Get going again</h2>
      <p className="help">
        A reload is worth trying first. If the problem comes back, it is most often caused
        by customizations: discard those before giving up the estimate.
      </p>
      <div className="row">
        <button title="Load the estimator again without changing anything" onClick={reload}>
          Reload
        </button>
        <button
          className="danger"
          title="Delete the customizations in use (Settings), keep the estimate, and load the estimator again on the bundled defaults"
          onClick={() => {
            if (!confirm('Delete your saved customizations and reload? This cannot be undone.'))
              return;
            clearSaved('overrides');
            reload();
          }}
        >
          Discard customizations and reload
        </button>
        <button
          className="danger"
          title="Delete the autosaved estimate, keep your customizations, and load the estimator again with a blank estimate"
          onClick={() => {
            if (!confirm('Delete the autosaved estimate and reload? This cannot be undone.')) return;
            clearSaved('estimate');
            reload();
          }}
        >
          Start a new estimate and reload
        </button>
      </div>
    </div>
  );
}
