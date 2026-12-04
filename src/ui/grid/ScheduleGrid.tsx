import { useRef } from 'react';
import { useStore } from '../store';
import { monthLabel, parseYearMonth } from '../../engine';
import { Warnings } from '../Warnings';
import { applyCellState, revertOverride, ruleActive } from './overrides';

/**
 * Environment × month grid. Rules paint the base schedule; clicking or dragging
 * toggles cells as overrides (badged). Right-click reverts a cell to its rule value.
 * Alt+click or double-click explains a cell (its cost lines and the rule behind it).
 */
export function ScheduleGrid() {
  const estimate = useStore((s) => s.estimate);
  const result = useStore((s) => s.result);
  const config = useStore((s) => s.config);
  const update = useStore((s) => s.update);
  const setExplain = useStore((s) => s.setExplain);

  const months = estimate.horizonMonths;
  // Target state while drag-painting; null when not painting.
  const paint = useRef<boolean | null>(null);

  const goLives = new Set(result.goLiveMonths.map((g) => g.month));
  const start = parseYearMonth(estimate.startYearMonth);

  // ruleValue is what the rules alone give the cell: a cell set back to it stores no
  // override (see applyCellState), which is also what keeps a double-click neutral.
  const setCell = (envInstanceId: string, month: number, active: boolean, ruleValue: boolean) =>
    update((e) => {
      const gridOverrides = applyCellState(e.gridOverrides, envInstanceId, month, active, ruleValue);
      return gridOverrides === e.gridOverrides ? e : { ...e, gridOverrides };
    });

  const revertCell = (envInstanceId: string, month: number) =>
    update((e) => {
      const gridOverrides = revertOverride(e.gridOverrides, envInstanceId, month);
      return gridOverrides === e.gridOverrides ? e : { ...e, gridOverrides };
    });

  const explainCell = (envInstanceId: string, name: string, month: number) =>
    setExplain({
      kind: 'cell',
      month,
      envInstanceId,
      title: `${name} — month ${month}`,
    });

  return (
    <div>
      <Warnings warnings={result.warnings} />
      <p className="help">
        Click or drag to switch cells on or off by hand (⤴ orange corner = manual
        override); right-click a cell to revert it to the rule. To see why a cell is on or
        off, Alt+click it. Green header = go-live month.
      </p>
      <div className="grid-wrap" onMouseLeave={() => (paint.current = null)}>
        <table
          className="schedule"
          onMouseUp={() => (paint.current = null)}
        >
          <thead>
            <tr>
              <th className="env-name">Environment</th>
              {Array.from({ length: months }, (_, i) => (
                <th
                  key={i}
                  className={goLives.has(i + 1) ? 'golive' : undefined}
                  title={[
                    start ? monthLabel(i + 1, start) : null,
                    goLives.has(i + 1) ? 'Go-live' : null,
                  ]
                    .filter(Boolean)
                    .join(' — ') || undefined}
                >
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.schedule.instances.map((inst, rowIdx) => {
              const row = result.schedule.cells[inst.id];
              const envType = config.environments.find((t) => t.id === inst.typeId);
              return (
                <tr key={inst.id}>
                  <td
                    className="env-name"
                    title={envType?.description}
                    style={{ cursor: 'help' }}
                  >
                    {inst.name}
                  </td>
                  {row.map((cell, mIdx) => (
                    <td
                      key={mIdx}
                      className={[
                        'cell',
                        cell.active ? 'active' : '',
                        cell.active && rowIdx % 2 ? 'alt' : '',
                        cell.overridden ? 'overridden' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      title={cellTitle(inst.name, mIdx + 1, cell.active, cell.ruleIds, cell.overridden)}
                      onMouseDown={(ev) => {
                        if (ev.button !== 0) return;
                        ev.preventDefault();
                        // Alt+click only explains (see onClick): no toggle, no paint.
                        if (ev.altKey) return;
                        paint.current = !cell.active;
                        setCell(inst.id, mIdx + 1, paint.current, ruleActive(cell));
                      }}
                      onMouseEnter={() => {
                        // Skip cells already in the target state — each setCell
                        // triggers a full recompute, so no-ops matter while dragging.
                        if (paint.current !== null && cell.active !== paint.current)
                          setCell(inst.id, mIdx + 1, paint.current, ruleActive(cell));
                      }}
                      onContextMenu={(ev) => {
                        ev.preventDefault();
                        // Nothing to revert on a rule cell; skip the recompute.
                        if (cell.overridden) revertCell(inst.id, mIdx + 1);
                      }}
                      onClick={(ev) => {
                        if (ev.altKey) explainCell(inst.id, inst.name, mIdx + 1);
                      }}
                      // A double-click has already toggled the cell twice by the time
                      // this fires; that pair cancels out, so the cell is explained as
                      // it stood before the gesture.
                      onDoubleClick={() => explainCell(inst.id, inst.name, mIdx + 1)}
                    />
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="help">
        Alt+click (or double-click) any cell to see its cost lines and the rule that
        scheduled it. Neither leaves an override behind: switching a cell back to what
        the rule says clears the override.
      </p>
      <RuleLegend />
    </div>
  );
}

function cellTitle(
  name: string,
  month: number,
  active: boolean,
  ruleIds: string[],
  overridden: boolean,
): string {
  const state = active ? 'running' : 'off';
  const rule = ruleIds.length ? `rule: ${ruleIds.join(', ')}` : 'no rule';
  // An overridden cell still names the rule underneath, so the tooltip shows what a
  // right-click would bring back.
  const why = overridden ? `manual override; ${rule}` : rule;
  return `${name}, month ${month}: ${state} (${why}). Click to switch, right-click to revert, Alt+click to explain.`;
}

function RuleLegend() {
  const config = useStore((s) => s.config);
  return (
    <details className="section">
      <summary>Scheduling rules in effect</summary>
      <div className="body">
        {config.rules.map((r) => (
          <p key={r.id} style={{ margin: '6px 0' }}>
            <span className="badge">{r.envTypeId}</span>
            <strong>{r.id}</strong>
            <br />
            <span className="muted">{r.rationale}</span>
          </p>
        ))}
        <p className="help">Rules can be edited in Settings → Scheduling rules.</p>
      </div>
    </details>
  );
}
