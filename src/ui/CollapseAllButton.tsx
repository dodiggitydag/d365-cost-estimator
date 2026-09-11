import { useEffect, useState } from 'react';

/**
 * Collapse / expand every `<details>` panel matched by `selector`. The panels stay
 * uncontrolled (the browser owns their open state); this just flips them in bulk
 * and tracks whether any is still open so the label reads right after a user
 * toggles one by hand.
 */
export function CollapseAllButton({ selector }: { selector: string }) {
  const [anyOpen, setAnyOpen] = useState(true);
  const panels = () => Array.from(document.querySelectorAll<HTMLDetailsElement>(selector));

  useEffect(() => {
    const refresh = () => setAnyOpen(panels().some((d) => d.open));
    refresh();
    // `toggle` doesn't bubble, so listen in the capture phase.
    document.addEventListener('toggle', refresh, true);
    return () => document.removeEventListener('toggle', refresh, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selector]);

  return (
    <button
      className="small"
      title={anyOpen ? 'Collapse every panel in this section' : 'Expand every panel in this section'}
      onClick={() => {
        const open = !anyOpen;
        for (const d of panels()) d.open = open;
        setAnyOpen(open);
      }}
    >
      {anyOpen ? 'Collapse all' : 'Expand all'}
    </button>
  );
}
