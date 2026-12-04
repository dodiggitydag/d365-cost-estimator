import { useStore } from './store';
import { downloadRaw, isoDateStamp, type SetAside } from '../model/persistence';

/**
 * The reason a copy was set aside: a summary line, then one line per problem. Long
 * lists go behind a disclosure so the banner stays a banner.
 */
function Reason({ setAside }: { setAside: SetAside }) {
  const [summary, ...details] = setAside.reason.split('\n').filter(Boolean);
  if (details.length === 0) return <> {summary}</>;
  const list = (
    <ul>
      {details.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
  return (
    <>
      {' '}
      {summary}
      {details.length <= 4 ? (
        <div className="banner-details">{list}</div>
      ) : (
        <details className="banner-details">
          <summary title="List each problem that was found">{details.length} problems</summary>
          {list}
        </details>
      )}
    </>
  );
}

/**
 * Saved customizations that could not be used. Without this the app either failed
 * to start (they were re-read, and threw, on every load) or would have had to drop
 * them silently; instead they wait here, as saved, until the user decides.
 */
export function QuarantinedOverridesBanner() {
  const quarantined = useStore((s) => s.quarantinedOverrides);
  const discard = useStore((s) => s.discardSetAside);
  if (!quarantined) return null;
  return (
    <div className="banner problem" role="alert" data-banner="quarantined-overrides">
      <strong>Your saved customizations could not be used</strong>, so the estimator
      started on the bundled defaults. They have not been deleted: they are kept in this
      browser, unapplied, until you discard them.
      <Reason setAside={quarantined} />
      <div className="banner-actions">
        <button
          className="small"
          title="Save the customizations exactly as they were stored, as a JSON file you can correct and load again with Settings → Import overrides"
          onClick={() =>
            downloadRaw(`config-overrides not-applied ${isoDateStamp()}.json`, quarantined.raw)
          }
        >
          Download my customizations
        </button>
        <button
          className="small danger"
          title="Delete the kept copy for good and remove this notice. Download it first if you may want it back."
          onClick={() => {
            if (confirm('Delete the customizations that could not be used? This cannot be undone.'))
              discard('overrides');
          }}
        >
          Discard them
        </button>
      </div>
    </div>
  );
}

/**
 * An autosaved estimate that would not open. The app used to start a new one in
 * its place and overwrite the old on the first edit, without a word.
 */
export function RejectedEstimateBanner() {
  const rejected = useStore((s) => s.rejectedEstimate);
  const discard = useStore((s) => s.discardSetAside);
  if (!rejected) return null;
  return (
    <div className="banner problem" role="alert" data-banner="rejected-estimate">
      <strong>The estimate you last had open could not be opened</strong>, so a new one
      was started. It has not been deleted: a copy is kept in this browser until you
      dismiss this notice.
      <Reason setAside={rejected} />
      <div className="banner-actions">
        <button
          className="small"
          title="Save the previous estimate exactly as it was stored, as a JSON file"
          onClick={() =>
            downloadRaw(`not-opened ${isoDateStamp()}.estimate.json`, rejected.raw)
          }
        >
          Download it
        </button>
        <button
          className="small danger"
          title="Delete the kept copy of the previous estimate for good and remove this notice. Download it first if you may want it back."
          onClick={() => {
            if (confirm('Delete the kept copy of the previous estimate? This cannot be undone.'))
              discard('estimate');
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

/** A change the engine could not compute: it was not applied, and this says why. */
export function ErrorBanner() {
  const error = useStore((s) => s.error);
  const dismiss = useStore((s) => s.dismissError);
  if (!error) return null;
  return (
    <div className="banner problem" role="alert" data-banner="error">
      {error} The values on screen are unchanged.
      <button
        className="small"
        title="Remove this message. The estimate on screen is the last one that could be calculated."
        onClick={dismiss}
      >
        Dismiss
      </button>
    </div>
  );
}
