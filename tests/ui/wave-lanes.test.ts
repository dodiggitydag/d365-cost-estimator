import { describe, expect, it } from 'vitest';
import type { Rollout } from '../../src/engine/types';
import { goLiveMonth } from '../../src/engine';
import { laneSegments, waveLanes, yearSpans } from '../../src/ui/rollouts/phaseKinds';

// A multi-wave, overlapping rollout set of the shape the Cowork skill produces:
// each later wave starts implementing before the previous one goes live.
const waves: Rollout[] = [
  {
    id: 'w1',
    name: 'Wave 1',
    phases: [
      { id: 'w1-i', kind: 'initiate', name: 'Mobilization', startMonth: 1, lengthMonths: 1 },
      { id: 'w1-b', kind: 'implement', name: 'Build', startMonth: 2, lengthMonths: 14 },
      { id: 'w1-p', kind: 'prepare', name: 'Cutover', startMonth: 16, lengthMonths: 3 },
      { id: 'w1-o', kind: 'operate', name: 'Operate', startMonth: 19, lengthMonths: 42 },
    ],
  },
  {
    id: 'w5',
    name: 'Wave 5',
    phases: [
      { id: 'w5-b', kind: 'implement', name: 'Implement', startMonth: 49, lengthMonths: 8 },
      { id: 'w5-p', kind: 'prepare', name: 'Cutover', startMonth: 57, lengthMonths: 3 },
      { id: 'w5-o', kind: 'operate', name: 'Operate', startMonth: 60, lengthMonths: 1 },
    ],
  },
];

describe('waveLanes', () => {
  it('clips phases to the horizon and flags the cut', () => {
    const lanes = waveLanes(waves[0], 60);
    expect(lanes.map((l) => [l.from, l.to])).toEqual([[1, 1], [2, 15], [16, 18], [19, 60]]);
    expect(lanes.map((l) => l.clipped)).toEqual([false, false, false, false]);

    const short = waveLanes(waves[0], 20);
    expect(short[3]).toMatchObject({ from: 19, to: 20, clipped: true });
  });

  it('drops phases entirely outside the horizon', () => {
    const lanes = waveLanes(waves[1], 50);
    expect(lanes.map((l) => l.phase.id)).toEqual(['w5-b']);
    expect(lanes[0]).toMatchObject({ from: 49, to: 50, clipped: true });
  });
});

describe('laneSegments', () => {
  it('merges each phase into one cell and splits at go-live', () => {
    const goLive = goLiveMonth(waves[0]);
    expect(goLive).toBe(18);
    const segs = laneSegments(waves[0], 60, goLive);
    expect(segs.map((s) => [s.from, s.to, s.span?.phase.id ?? null])).toEqual([
      [1, 1, 'w1-i'],
      [2, 15, 'w1-b'],
      [16, 18, 'w1-p'],
      [19, 60, 'w1-o'],
    ]);
    expect(segs.map((s) => s.start)).toEqual([true, true, true, true]);
    expect(segs.map((s) => s.goLive)).toEqual([false, false, true, false]);
    expect(segs.reduce((n, s) => n + (s.to - s.from + 1), 0)).toBe(60);
  });

  it('paints gaps before the first phase and after the last', () => {
    const segs = laneSegments(waves[1], 60, goLiveMonth(waves[1]));
    expect(segs[0]).toMatchObject({ from: 1, to: 48, span: null, start: false });
    expect(segs.map((s) => s.span?.phase.id ?? null)).toEqual([null, 'w5-b', 'w5-p', 'w5-o']);
    expect(segs[2]).toMatchObject({ to: 59, goLive: true });
  });

  it('splits a phase when go-live falls inside it (override) and keeps one label', () => {
    const r: Rollout = { ...waves[1], goLiveMonthOverride: 52 };
    const segs = laneSegments(r, 60, goLiveMonth(r));
    const build = segs.filter((s) => s.span?.phase.id === 'w5-b');
    expect(build.map((s) => [s.from, s.to, s.start, s.goLive])).toEqual([
      [49, 52, true, true],
      [53, 56, false, false],
    ]);
  });

  it('lets a later overlapping phase win the paint', () => {
    const r: Rollout = {
      id: 'x',
      name: 'x',
      phases: [
        { id: 'a', kind: 'implement', name: 'A', startMonth: 1, lengthMonths: 6 },
        { id: 'b', kind: 'prepare', name: 'B', startMonth: 4, lengthMonths: 2 },
      ],
    };
    const segs = laneSegments(r, 8, goLiveMonth(r));
    expect(segs.map((s) => [s.from, s.to, s.span?.phase.id ?? null])).toEqual([
      [1, 3, 'a'],
      [4, 5, 'b'],
      [6, 6, 'a'],
      [7, 8, null],
    ]);
  });
});

describe('yearSpans', () => {
  it('groups months by calendar year from the start month', () => {
    expect(yearSpans({ y: 2027, m: 4 }, 60)).toEqual([
      { label: '2027', from: 1, to: 9 },
      { label: '2028', from: 10, to: 21 },
      { label: '2029', from: 22, to: 33 },
      { label: '2030', from: 34, to: 45 },
      { label: '2031', from: 46, to: 57 },
      { label: '2032', from: 58, to: 60 },
    ]);
  });
});
