import { useStore } from '../store';
import { goLiveMonth, monthLabel, parseYearMonth } from '../../engine';
import { KINDS, KIND_LABELS, laneSegments, yearSpans } from './phaseKinds';

/**
 * Rollout waves Gantt: one lane per rollout, one bar per phase (coloured by kind),
 * a green edge on each lane's go-live month. Built on the same `table.schedule`
 * cells as the environment Schedule grid so the two read as one timeline.
 */
export function WaveChart() {
  const estimate = useStore((s) => s.estimate);
  const result = useStore((s) => s.result);

  const months = estimate.horizonMonths;
  const start = parseYearMonth(estimate.startYearMonth);
  const goLives = new Set(result.goLiveMonths.map((g) => g.month));
  const years = start ? yearSpans(start, months) : null;
  const kindsUsed = KINDS.filter((k) =>
    estimate.rollouts.some((r) => r.phases.some((p) => p.kind === k)),
  );

  return (
    <div className="wave-chart">
      <div className="grid-wrap">
        <table className="schedule waves">
          <thead>
            {years && (
              <tr>
                <th className="env-name" />
                {years.map((y) => (
                  <th key={y.label} className="year" colSpan={y.to - y.from + 1}>
                    {y.label}
                  </th>
                ))}
              </tr>
            )}
            <tr>
              <th className="env-name">Rollout</th>
              {Array.from({ length: months }, (_, i) => (
                <th
                  key={i}
                  className={goLives.has(i + 1) ? 'golive' : undefined}
                  title={
                    [start ? monthLabel(i + 1, start) : null, goLives.has(i + 1) ? 'Go-live' : null]
                      .filter(Boolean)
                      .join(' — ') || undefined
                  }
                >
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {estimate.rollouts.map((r) => {
              const goLive = goLiveMonth(r);
              return (
                <tr key={r.id}>
                  <td
                    className="env-name"
                    title={`${r.name} — go-live: month ${goLive}${start ? ` (${monthLabel(goLive, start)})` : ''}`}
                  >
                    {r.name}
                  </td>
                  {laneSegments(r, months, goLive).map((seg) => {
                    const span = seg.span;
                    const width = seg.to - seg.from + 1;
                    const range =
                      seg.from === seg.to
                        ? `month ${seg.from}`
                        : `months ${seg.from}–${seg.to}`;
                    const cal = start
                      ? ` (${monthLabel(seg.from, start)}${seg.from === seg.to ? '' : ` – ${monthLabel(seg.to, start)}`})`
                      : '';
                    const title = span
                      ? `${r.name} · ${span.phase.name} (${KIND_LABELS[span.phase.kind]}), ${range}${cal}${seg.goLive ? ' · go-live' : ''}${span.clipped ? ' · runs past the horizon' : ''}`
                      : seg.goLive
                        ? `${r.name} · go-live, month ${seg.to}`
                        : undefined;
                    return (
                      <td
                        key={seg.from}
                        colSpan={width}
                        className={[
                          span ? `bar phase-${span.phase.kind}` : 'gap',
                          seg.start ? 'phase-start' : '',
                          seg.goLive ? 'golive-mark' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        title={title}
                      >
                        {span && seg.start && width >= 3 && (
                          <span className="phase-label">{span.phase.name}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="wave-legend">
        {kindsUsed.map((k) => (
          <span key={k}>
            <i style={{ background: `var(--phase-${k})` }} />
            {KIND_LABELS[k]}
          </span>
        ))}
        <span>
          <i className="golive-glyph" />
          Go-live (end of the bar)
        </span>
        <span className="muted">
          One lane per rollout — overlapping lanes are the phased deployment.
        </span>
      </div>
    </div>
  );
}
