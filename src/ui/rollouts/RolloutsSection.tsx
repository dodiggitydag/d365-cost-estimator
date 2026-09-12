import { Fragment } from 'react';
import { useStore } from '../store';
import { addRollout, patchById } from '../../model/estimate';
import { goLiveMonth, monthLabel, parseYearMonth } from '../../engine';
import type { Phase, PhaseKind, Rollout } from '../../engine/types';
import { Warnings } from '../Warnings';
import { KINDS } from './phaseKinds';
import { WaveChart } from './WaveChart';

/**
 * Timeline inputs, one horizontal row per rollout, in the same table idiom as the
 * Environment plan grid, with the wave Gantt directly underneath.
 */
export function RolloutsSection() {
  const estimate = useStore((s) => s.estimate);
  const result = useStore((s) => s.result);
  const update = useStore((s) => s.update);

  const patchRollout = (rolloutId: string, patch: Partial<Rollout>) =>
    update((e) => ({ ...e, rollouts: patchById(e.rollouts, rolloutId, patch) }));

  const setPhase = (rollout: Rollout, phaseId: string, patch: Partial<Phase>) =>
    patchRollout(rollout.id, { phases: patchById(rollout.phases, phaseId, patch) });

  const start = parseYearMonth(estimate.startYearMonth);
  const maxPhases = Math.max(1, ...estimate.rollouts.map((r) => r.phases.length));
  const columns = maxPhases + 3; // rollout, go-live, phases…, actions

  return (
    <div>
      <details className="section">
        <summary>Timeline &amp; rollout inputs</summary>
        <div className="body">
          <p className="help">
            Phases follow Microsoft Success by Design (Initiate → Implement → Prepare → Operate).
            Go-live defaults to the end of Prepare. Phased deployment? Add a rollout — each gets
            its own go-live, and the chart below shows how the waves overlap.
          </p>
          <div className="row rollout-settings">
            <label>Horizon (months)</label>
            <input
              type="number"
              min={1}
              max={60}
              value={estimate.horizonMonths}
              onChange={(ev) =>
                update((e) => ({
                  ...e,
                  horizonMonths: clamp(parseInt(ev.target.value) || 36, 1, 60),
                }))
              }
            />
            <label>Anticipated start</label>
            <input
              type="month"
              value={estimate.startYearMonth ?? ''}
              onChange={(ev) =>
                update((e) => ({ ...e, startYearMonth: ev.target.value || undefined }))
              }
            />
            <span className="muted">enables calendar-year view</span>
            <button
              title="Add a phased-deployment rollout with its own Implement/Prepare phases and go-live, starting after the last one"
              onClick={() => update((e) => addRollout(e))}
            >
              + Add rollout
            </button>
          </div>

          <div className="grid-wrap">
            <table className="schedule rollouts">
              <thead>
                <tr>
                  <th className="env-name">Rollout</th>
                  <th>Go-live</th>
                  {Array.from({ length: maxPhases }, (_, i) => (
                    <th key={i}>Phase {i + 1}</th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {estimate.rollouts.map((r) => {
                  const goLive = goLiveMonth(r);
                  const warnings = result.warnings.filter((w) => w.rolloutId === r.id);
                  return (
                    <Fragment key={r.id}>
                      <tr>
                        <td className="env-name">
                          <input
                            type="text"
                            value={r.name}
                            onChange={(ev) => patchRollout(r.id, { name: ev.target.value })}
                          />
                        </td>
                        <td className="golive-cell">
                          <span className="badge">
                            month {goLive}
                            {start ? ` (${monthLabel(goLive, start)})` : ''}
                          </span>
                        </td>
                        {Array.from({ length: maxPhases }, (_, i) => {
                          const p = r.phases[i];
                          return (
                            <td key={p?.id ?? `empty-${i}`}>
                              {p && (
                                <div className="phase-cell">
                                  <input
                                    type="text"
                                    value={p.name}
                                    title="Phase name"
                                    onChange={(ev) => setPhase(r, p.id, { name: ev.target.value })}
                                  />
                                  <select
                                    className={`kind-${p.kind}`}
                                    value={p.kind}
                                    title="Phase kind — scheduling rules anchor to kinds"
                                    onChange={(ev) =>
                                      setPhase(r, p.id, { kind: ev.target.value as PhaseKind })
                                    }
                                  >
                                    {KINDS.map((k) => (
                                      <option key={k} value={k}>
                                        {k}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="number"
                                    min={1}
                                    value={p.startMonth}
                                    title="Start month"
                                    onChange={(ev) =>
                                      setPhase(r, p.id, { startMonth: parseInt(ev.target.value) || 1 })
                                    }
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    value={p.lengthMonths}
                                    title="Length in months"
                                    onChange={(ev) =>
                                      setPhase(r, p.id, {
                                        lengthMonths: parseInt(ev.target.value) || 1,
                                      })
                                    }
                                  />
                                  <button
                                    className="small danger"
                                    title="Remove phase"
                                    onClick={() =>
                                      patchRollout(r.id, {
                                        phases: r.phases.filter((q) => q.id !== p.id),
                                      })
                                    }
                                  >
                                    ✕
                                  </button>
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="actions">
                          <button
                            className="small"
                            title="Add a phase to this rollout (rules anchor to phase kinds, so set the kind)"
                            onClick={() =>
                              patchRollout(r.id, {
                                phases: [
                                  ...r.phases,
                                  {
                                    id: `${r.id}-p${Date.now()}`,
                                    kind: 'custom',
                                    name: 'New phase',
                                    startMonth: 1,
                                    lengthMonths: 1,
                                  },
                                ],
                              })
                            }
                          >
                            + phase
                          </button>
                          {estimate.rollouts.length > 1 && (
                            <button
                              className="small danger"
                              title="Remove rollout"
                              onClick={() =>
                                update((e) => ({
                                  ...e,
                                  rollouts: e.rollouts.filter((x) => x.id !== r.id),
                                }))
                              }
                            >
                              ✕
                            </button>
                          )}
                        </td>
                      </tr>
                      {warnings.length > 0 && (
                        <tr>
                          <td colSpan={columns} className="warning-cell">
                            <Warnings warnings={warnings} title="Phase order problem" />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </details>

      <WaveChart />
    </div>
  );
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
