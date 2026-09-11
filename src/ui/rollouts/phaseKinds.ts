import type { Phase, PhaseKind, Rollout } from '../../engine/types';

/**
 * Pure helpers behind the Rollout waves section. No React here so the lane math
 * is unit-testable without a DOM.
 *
 * Phase-kind colours live in styles.css as `--phase-<kind>` custom properties so
 * the kind <select> border, the Gantt bars and the legend share one definition.
 * The palette (violet → blue → orange → aqua → yellow, in lane order) passed the
 * dataviz colour-vision checks; aqua and yellow sit under 3:1 on white, which is
 * why every bar carries its phase name and the input table doubles as the table
 * view.
 */
export const KINDS: PhaseKind[] = ['initiate', 'implement', 'prepare', 'operate', 'custom'];

export const KIND_LABELS: Record<PhaseKind, string> = {
  initiate: 'Initiate',
  implement: 'Implement',
  prepare: 'Prepare',
  operate: 'Operate',
  custom: 'Custom',
};

/** A phase clipped to the horizon. `from`/`to` are inclusive 1-based months. */
export interface LaneSpan {
  phase: Phase;
  from: number;
  to: number;
  /** True when the phase runs past the horizon and was cut short. */
  clipped: boolean;
}

/** Clip every phase of a rollout to [1, horizon]; phases entirely outside are dropped. */
export function waveLanes(rollout: Rollout, horizon: number): LaneSpan[] {
  const spans: LaneSpan[] = [];
  for (const phase of rollout.phases) {
    const rawFrom = phase.startMonth;
    const rawTo = phase.startMonth + phase.lengthMonths - 1;
    const from = Math.max(1, rawFrom);
    const to = Math.min(horizon, rawTo);
    if (to < from) continue;
    spans.push({ phase, from, to, clipped: rawTo > horizon || rawFrom < 1 });
  }
  return spans;
}

/**
 * One table cell of a Gantt lane. Consecutive months painted by the same phase
 * are merged; a run is split after the go-live month so the go-live marker can
 * sit on the cell that ends exactly there.
 */
export interface LaneSegment {
  from: number;
  to: number;
  /** Null for an unpainted gap. */
  span: LaneSpan | null;
  /** First segment of a contiguous run for this phase — carries the label and the surface gap. */
  start: boolean;
  /** This segment ends on the rollout's go-live month. */
  goLive: boolean;
}

export function laneSegments(rollout: Rollout, horizon: number, goLive: number): LaneSegment[] {
  const spans = waveLanes(rollout, horizon);
  // Later phases win when two overlap inside one rollout — the schedule warnings
  // already flag that case, the chart just has to stay readable.
  const owner: (LaneSpan | null)[] = Array.from({ length: horizon }, () => null);
  for (const s of spans) for (let m = s.from; m <= s.to; m++) owner[m - 1] = s;

  const segments: LaneSegment[] = [];
  let m = 1;
  while (m <= horizon) {
    const span = owner[m - 1];
    let to = m;
    while (to < horizon && owner[to] === span && to !== goLive) to++;
    const prev = segments[segments.length - 1];
    segments.push({
      from: m,
      to,
      span,
      start: span !== null && (!prev || prev.span !== span),
      goLive: to === goLive,
    });
    m = to + 1;
  }
  return segments;
}

/** Calendar-year header groups for a horizon starting at `start`. */
export interface YearSpan {
  label: string;
  from: number;
  to: number;
}

export function yearSpans(start: { y: number; m: number }, horizon: number): YearSpan[] {
  const out: YearSpan[] = [];
  for (let month = 1; month <= horizon; month++) {
    const idx = start.m - 1 + (month - 1);
    const year = start.y + Math.floor(idx / 12);
    const last = out[out.length - 1];
    if (last && last.label === String(year)) last.to = month;
    else out.push({ label: String(year), from: month, to: month });
  }
  return out;
}
