import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { priceCustomizations } from '../../model/catalogs';
import { effectiveConfig, type ConfigOverrides } from '../../model/config';
import { downloadJson, explainError, parseOverridesJson } from '../../model/persistence';
import { configOverridesSchema } from '../../model/schemas';
import { JsonFileButton } from '../JsonFileButton';

type SectionKey =
  | 'pricing'
  | 'licenses'
  | 'environments'
  | 'rules'
  | 'commerce'
  | 'starterItems';

const SECTIONS: { key: SectionKey; label: string; help: string }[] = [
  {
    key: 'pricing',
    label: 'Prices',
    help: 'Every price with its licensing-guide citation, for the catalog this estimate is priced on. Only the entries you change are kept as your customizations; the rest keep following the bundled catalogs, so a price refresh still reaches them. Leave "version" alone: it names the catalog your edits are compared against.',
  },
  {
    key: 'licenses',
    label: 'License types & entitlements',
    help: 'Per-user storage accruals, tenant base entitlements, Copilot credits.',
  },
  {
    key: 'environments',
    label: 'Environment plan',
    help: 'Environment types, methodology descriptions, cost components, default storage demand.',
  },
  {
    key: 'rules',
    label: 'Scheduling rules',
    help: 'When each environment turns on/off relative to phases and go-live.',
  },
  {
    key: 'commerce',
    label: 'Commerce tiers & bands',
    help: 'e-Commerce tier/band transaction entitlements, Scale Unit sizes, add-on price refs. Dollar values stay in Prices.',
  },
  {
    key: 'starterItems',
    label: 'Starter cost items',
    help: 'Your organization\'s own rows (ISVs you always propose, your own IP) that every NEW estimate starts with, after the built-in tooling rows. Each row: id, name, category (licensing-ms, payg-ms, isv, custom), monthlyAmount, and optional from/to (a month number, or "projectStart", "goLive", "horizon"), sourceUrl, notes. An id that matches a built-in row (ado-basic, example-fabric…) replaces it. The estimate on screen is not changed: start a new estimate to pick them up.',
  },
];

/**
 * Validate one section with the same schema the file-import path uses. This checks
 * the section on its own; what it references in the other sections is checked by
 * the store's `setOverrides`, on the config as a whole, before anything is saved.
 */
function validateSection(key: SectionKey, data: unknown): void {
  configOverridesSchema.shape[key].unwrap().parse(data);
}

export function SettingsPanel() {
  const config = useStore((s) => s.config);
  const overrides = useStore((s) => s.overrides);
  const setOverrides = useStore((s) => s.setOverrides);
  const [error, setError] = useState<string | null>(null);

  return (
    <div>
      <p className="help">
        These are the editable defaults. Changes apply immediately, persist in this
        browser, and can be exported as a <code>config-overrides.json</code> to share.
      </p>
      <div className="row">
        <button
          title="Download every section as one config-overrides.json to share your team's defaults"
          onClick={() => downloadJson('config-overrides.json', overrides ?? config)}
        >
          Export overrides
        </button>
        <JsonFileButton
          label="Import overrides…"
          small
          tooltip="Load a config-overrides.json — its sections replace the bundled defaults; in Prices, only the entries that differ from the bundled catalog are kept. A file that refers to something that does not exist is not applied."
          onText={(text) => {
            setOverrides(parseOverridesJson(text));
            setError(null);
          }}
          onError={(err) => setError(`Import failed, nothing was changed.\n${explainError(err)}`)}
        />
        <button
          className="danger"
          title="Discard every customization in every section and return to the bundled catalog"
          onClick={() => {
            if (!confirm('Discard all config customizations and restore defaults?')) return;
            try {
              setOverrides(null);
              setError(null);
            } catch (err) {
              setError(`Defaults not restored. ${explainError(err)}`);
            }
          }}
        >
          Restore defaults
        </button>
        {overrides ? (
          <span className="badge override">customized</span>
        ) : (
          <span className="badge">defaults</span>
        )}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {SECTIONS.map((s) => (
        <SectionEditor key={s.key} section={s} />
      ))}
    </div>
  );
}

function SectionEditor({
  section,
}: {
  section: { key: SectionKey; label: string; help: string };
}) {
  const config = useStore((s) => s.config);
  const overrides = useStore((s) => s.overrides);
  const setOverrides = useStore((s) => s.setOverrides);
  const pinnedVersion = useStore((s) => s.estimate.meta.catalogVersion);
  const current = config[section.key];
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const serialized = useMemo(() => JSON.stringify(current, null, 2), [current]);

  /** Shared by the editor's Apply and the file import: validate, merge, persist. */
  const applyText = (raw: string, errPrefix = '') => {
    try {
      const data = JSON.parse(raw);
      validateSection(section.key, data);
      const next: ConfigOverrides = { ...(overrides ?? {}), [section.key]: data };
      setOverrides(next);
      setError(null);
      setText(null);
    } catch (err) {
      setError(`${errPrefix}${explainError(err)}`);
    }
  };

  const revert = () => {
    if (!overrides) return;
    const next = { ...overrides };
    delete next[section.key];
    try {
      // Can be refused: another customized section may rely on an entry only this
      // one adds (a license type priced by a custom price id).
      setOverrides(Object.keys(next).length ? next : null);
      setText(null);
      setError(null);
    } catch (err) {
      setError(`Not reverted. ${explainError(err)}`);
    }
  };

  const isOverridden = overrides?.[section.key] !== undefined;
  // A saved pricing override is a whole catalog, but only the entries that differ
  // from the bundled one are in effect; an untouched copy customizes nothing.
  const customPrices = useMemo(
    () => (overrides?.pricing ? priceCustomizations(overrides.pricing).length : 0),
    [overrides?.pricing],
  );
  const badge =
    section.key !== 'pricing'
      ? isOverridden && 'customized'
      : customPrices > 0 && `${customPrices} customized`;

  return (
    <details className="section">
      <summary>
        {section.label} {badge && <span className="badge override">{badge}</span>}
      </summary>
      <div className="body">
        <p className="help">{section.help}</p>
        <textarea
          className="json-editor"
          value={text ?? serialized}
          onChange={(ev) => setText(ev.target.value)}
          spellCheck={false}
        />
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button
            className="primary"
            title="Check the JSON above against the schema and against the other sections it refers to, then make it the active config. Nothing is saved if either check fails."
            onClick={() => text !== null && applyText(text)}
            disabled={text === null}
          >
            Validate &amp; apply
          </button>
          <button
            title="Throw away your unapplied edits and show the active config again"
            onClick={() => setText(null)}
            disabled={text === null}
          >
            Discard edits
          </button>
          <button
            title="Remove this section's customization and recompute with the bundled default"
            onClick={revert}
            disabled={!isOverridden}
          >
            Revert to bundled default
          </button>
          <button
            className="small"
            title="Fill the editor with the factory default for comparison or as a starting point — nothing applies until Validate & apply"
            onClick={() =>
              // For Prices the default is the catalog this estimate is priced on,
              // not the newest: applying the newest here would customize nothing.
              setText(
                JSON.stringify(effectiveConfig(null, pinnedVersion)[section.key], null, 2),
              )
            }
          >
            Load default into editor
          </button>
        </div>
        <div className="row">
          <button
            className="small"
            title="Download just this section as a JSON file"
            onClick={() => downloadJson(`${section.key}.json`, current)}
          >
            Export JSON
          </button>
          <JsonFileButton
            label="Import JSON…"
            small
            tooltip="Load a JSON file into this section. It is validated like an edit and applied immediately; a file that fails either check is not applied."
            onText={(t) => applyText(t, 'Import failed: ')}
            onError={(err) => setError(`Import failed: ${explainError(err)}`)}
          />
          <span className="help">
            share just this section (e.g. your environment plan) as a file
          </span>
        </div>
      </div>
    </details>
  );
}
