import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/model/config';
import {
  addEnvInstance,
  addPhase,
  addRollout,
  newEstimate,
  nextFreeId,
  removeEnvInstance,
} from '../../src/model/estimate';
import { buildSchedule, goLiveMonth, inputWarnings } from '../../src/engine';
import type { Estimate } from '../../src/engine/types';

const config = defaultConfig();

function ids(rows: { id: string }[]): string[] {
  return rows.map((r) => r.id);
}

function instanceIds(est: Estimate): string[] {
  return ids(buildSchedule(est, config).instances);
}

describe('nextFreeId', () => {
  const make = (n: number) => `row-${n}`;

  it('returns the starting id when it is free', () => {
    expect(nextFreeId([], make)).toEqual({ id: 'row-1', n: 1 });
    expect(nextFreeId(['row-1', 'row-2'], make, 3)).toEqual({ id: 'row-3', n: 3 });
  });

  it('skips ids that are taken, including a run of them', () => {
    // The count-based scheme after deleting a middle row: two rows, next would be 3.
    expect(nextFreeId(['row-1', 'row-3'], make, 3)).toEqual({ id: 'row-4', n: 4 });
    expect(nextFreeId(['row-3', 'row-4', 'row-5'], make, 3)).toEqual({ id: 'row-6', n: 6 });
  });

  it('never looks below the starting number', () => {
    expect(nextFreeId(['row-5'], make, 4)).toEqual({ id: 'row-4', n: 4 });
    expect(nextFreeId(new Set(['row-1']), make, 2)).toEqual({ id: 'row-2', n: 2 });
  });

  it('treats a nonsense start as 1', () => {
    expect(nextFreeId([], make, 0).n).toBe(1);
    expect(nextFreeId([], make, -3).n).toBe(1);
    expect(nextFreeId(['row-1'], make, 1.7).n).toBe(2);
  });
});

describe('addRollout', () => {
  it('numbers and places a second wave after the first go-live', () => {
    const est = addRollout(newEstimate(config));
    expect(ids(est.rollouts)).toEqual(['rollout-1', 'rollout-2']);
    expect(est.rollouts[1].name).toBe('Rollout 2');
    // Rollout 1 goes live at month 10 (Prepare 9–10); its Operate phase runs to the
    // horizon and must not push the next wave past it.
    expect(est.rollouts[1].phases.map((p) => [p.kind, p.startMonth, p.lengthMonths])).toEqual([
      ['implement', 11, 4],
      ['prepare', 15, 2],
      ['operate', 17, 20],
    ]);
  });

  it('never reuses an id after a middle rollout is deleted', () => {
    let est = newEstimate(config);
    est = addRollout(addRollout(est)); // rollout-1, rollout-2, rollout-3
    est = { ...est, rollouts: est.rollouts.filter((r) => r.id !== 'rollout-2') };
    est = addRollout(est);
    // The count-based id was rollout-3 again: one edit or removal then hit both rows.
    expect(ids(est.rollouts)).toEqual(['rollout-1', 'rollout-3', 'rollout-4']);
    expect(est.rollouts[2].name).toBe('Rollout 4');
    expect(new Set(ids(est.rollouts)).size).toBe(3);
    expect(inputWarnings(est, config)).toEqual([]);
    // Phase ids derive from the rollout id, so they are unique across waves too.
    const phaseIds = est.rollouts.flatMap((r) => ids(r.phases));
    expect(new Set(phaseIds).size).toBe(phaseIds.length);
  });

  it('skips over ids already used by a loaded file', () => {
    const est = newEstimate(config);
    est.rollouts.push({ id: 'rollout-3', name: 'From JSON', phases: [] });
    est.rollouts.push({ id: 'rollout-4', name: 'From JSON too', phases: [] });
    expect(addRollout(est).rollouts[3].id).toBe('rollout-5');
  });

  it('does not throw when the last rollout has no phases', () => {
    const est = newEstimate(config);
    est.rollouts.push({ id: 'rollout-2', name: 'Emptied', phases: [] });
    const next = addRollout(est);
    // Starts after the latest go-live anchor found anywhere: rollout 1's Prepare (10).
    expect(next.rollouts[2].phases[0].startMonth).toBe(11);
    expect(goLiveMonth(next.rollouts[2])).toBe(16);
  });

  it('starts at month 1 when no rollout has any phase', () => {
    const est = newEstimate(config);
    est.rollouts = [{ id: 'rollout-1', name: 'Rollout 1', phases: [] }];
    const next = addRollout(est);
    expect(next.rollouts[1].phases.map((p) => [p.kind, p.startMonth])).toEqual([
      ['implement', 1],
      ['prepare', 5],
      ['operate', 7],
    ]);
    // ...and with no rollouts at all (not reachable from the UI, but must not throw).
    expect(addRollout({ ...est, rollouts: [] }).rollouts[0].id).toBe('rollout-1');
  });

  it('follows the latest wave, not the last one in the list', () => {
    let est = addRollout(newEstimate(config)); // rollout-2 goes live at 16
    est = { ...est, rollouts: [est.rollouts[1], est.rollouts[0]] };
    expect(addRollout(est).rollouts[2].phases[0].startMonth).toBe(17);
  });

  it('a rollout without a Prepare phase anchors on its last phase', () => {
    const est = newEstimate(config);
    est.rollouts = [
      {
        id: 'rollout-1',
        name: 'Rollout 1',
        phases: [{ id: 'p1', kind: 'implement', name: 'Implement', startMonth: 3, lengthMonths: 5 }],
      },
    ];
    expect(addRollout(est).rollouts[1].phases[0].startMonth).toBe(8);
  });
});

describe('addPhase', () => {
  it('appends a blank custom phase with a deterministic, unused id', () => {
    const rollout = newEstimate(config).rollouts[0];
    const next = addPhase(rollout);
    expect(next.phases).toHaveLength(rollout.phases.length + 1);
    expect(next.phases.at(-1)).toEqual({
      id: 'rollout-1-p5',
      kind: 'custom',
      name: 'New phase',
      startMonth: 1,
      lengthMonths: 1,
    });
    // The input is not mutated.
    expect(rollout.phases).toHaveLength(4);
  });

  it('never reuses an id after a phase is deleted', () => {
    let rollout = addPhase(addPhase(newEstimate(config).rollouts[0])); // …-p5, …-p6
    rollout = { ...rollout, phases: rollout.phases.filter((p) => p.id !== 'rollout-1-p5') };
    rollout = addPhase(rollout);
    expect(ids(rollout.phases).slice(-2)).toEqual(['rollout-1-p6', 'rollout-1-p7']);
    expect(new Set(ids(rollout.phases)).size).toBe(rollout.phases.length);
  });

  it('works on a rollout with no phases', () => {
    expect(ids(addPhase({ id: 'r', name: 'R', phases: [] }).phases)).toEqual(['r-p1']);
  });
});

describe('addEnvInstance', () => {
  it('numbers an added instance after the ones already in the plan', () => {
    const est = newEstimate(config); // 4 concurrent developers → DEV01…DEV04
    const withDev = addEnvInstance(est, config, 'DEV');
    expect(withDev.environments.at(-1)).toEqual({
      id: 'DEV-x5',
      typeId: 'DEV',
      name: 'Developer 5 (added)',
    });
    const withPerf = addEnvInstance(est, config, 'PERF');
    expect(withPerf.environments.at(-1)?.id).toBe('PERF-x1');
    expect(instanceIds(withPerf)).toContain('PERF-x1');
  });

  it('every add produces a new row, even after an earlier one was removed', () => {
    let est = newEstimate(config);
    est = addEnvInstance(est, config, 'PERF'); // PERF-x1
    est = addEnvInstance(est, config, 'PERF'); // PERF-x2
    est = removeEnvInstance(est, config, 'PERF-x1');
    // One PERF is left, so the count-based id was PERF-x2 again — already there, and
    // the add silently did nothing.
    est = addEnvInstance(est, config, 'PERF');
    expect(ids(est.environments)).toEqual(['PERF-x2', 'PERF-x3']);
    expect(instanceIds(est).filter((id) => id.startsWith('PERF'))).toEqual(['PERF-x2', 'PERF-x3']);
    expect(inputWarnings(est, config)).toEqual([]);
  });

  it('skips an id that is disabled, which would otherwise be filtered straight out', () => {
    const est = newEstimate(config);
    est.disabledEnvIds = ['PERF-x1'];
    const next = addEnvInstance(est, config, 'PERF');
    expect(next.environments.at(-1)?.id).toBe('PERF-x2');
    expect(instanceIds(next)).toContain('PERF-x2');
  });

  it('skips ids a loaded file already uses', () => {
    const est = newEstimate(config);
    est.environments = [{ id: 'PROD-x2', typeId: 'PROD', name: 'Production 2' }];
    // Two PROD instances in the plan → next number is 3.
    expect(addEnvInstance(est, config, 'PROD').environments.at(-1)?.id).toBe('PROD-x3');
    est.environments.push({ id: 'PROD-x3', typeId: 'TRAIN', name: 'Mislabelled' });
    expect(addEnvInstance(est, config, 'PROD').environments.at(-1)?.id).toBe('PROD-x4');
  });

  it('ignores an unknown environment type', () => {
    const est = newEstimate(config);
    expect(addEnvInstance(est, config, 'NOPE')).toBe(est);
  });
});

describe('removeEnvInstance', () => {
  const customized = {
    id: 'PROD',
    typeId: 'PROD',
    name: 'Production (EU)',
    storageSteps: [{ fromMonth: 1, gb: { fscmData: 400 } }],
  };

  it('disables a rule-generated id saved WITHOUT fromRule, keeping its customizations', () => {
    // The trap: generated JSON often saves PROD without the flag. Deleting the entry
    // let the rule regenerate a default PROD, so Remove appeared to do nothing and
    // the 400 GB override was gone.
    const est = newEstimate(config);
    est.environments = [customized];
    est.gridOverrides = [
      { envInstanceId: 'PROD', month: 3, active: true },
      { envInstanceId: 'UAT', month: 3, active: false },
    ];
    expect(instanceIds(est)).toContain('PROD');

    const next = removeEnvInstance(est, config, 'PROD');
    expect(instanceIds(next)).not.toContain('PROD');
    expect(next.disabledEnvIds).toEqual(['PROD']);
    expect(next.environments).toEqual([customized]);
    // Painted cells for the removed row go; other rows keep theirs.
    expect(next.gridOverrides).toEqual([{ envInstanceId: 'UAT', month: 3, active: false }]);

    // Restoring (dropping the id from disabledEnvIds) brings the customized row back.
    const restored = { ...next, disabledEnvIds: [] };
    expect(buildSchedule(restored, config).instances.find((i) => i.id === 'PROD')).toEqual(customized);
  });

  it('disables rule-generated ids with fromRule: true, and ones never saved at all', () => {
    const est = newEstimate(config);
    est.environments = [{ ...customized, fromRule: true }];
    const next = removeEnvInstance(removeEnvInstance(est, config, 'PROD'), config, 'DEV02');
    expect(next.disabledEnvIds).toEqual(['PROD', 'DEV02']);
    expect(next.environments).toHaveLength(1);
    expect(instanceIds(next)).not.toContain('PROD');
    expect(instanceIds(next)).not.toContain('DEV02');
  });

  it('deletes a user-added instance outright', () => {
    let est = newEstimate(config);
    est = addEnvInstance(est, config, 'PERF');
    est.gridOverrides = [{ envInstanceId: 'PERF-x1', month: 5, active: true }];
    const next = removeEnvInstance(est, config, 'PERF-x1');
    expect(next.environments).toEqual([]);
    expect(next.disabledEnvIds).toEqual([]);
    expect(next.gridOverrides).toEqual([]);
    expect(instanceIds(next)).not.toContain('PERF-x1');
  });

  it('decides from the current rules, not from a stale flag', () => {
    // An extra DEV beyond the rule count is a user row whatever its flag says…
    const est = newEstimate(config);
    est.team.concurrentDevs = 2;
    est.environments = [{ id: 'DEV-x3', typeId: 'DEV', name: 'Extra dev' }];
    expect(removeEnvInstance(est, config, 'DEV-x3').environments).toEqual([]);
    // …and with the rules switched off, even PROD is just a saved row.
    const noRules = { ...config, rules: [] };
    const manual = { ...est, environments: [customized] };
    const next = removeEnvInstance(manual, noRules, 'PROD');
    expect(next.environments).toEqual([]);
    expect(next.disabledEnvIds).toEqual([]);
  });

  it('does not list an id as disabled twice', () => {
    const est = newEstimate(config);
    const once = removeEnvInstance(est, config, 'TRAIN');
    expect(removeEnvInstance(once, config, 'TRAIN').disabledEnvIds).toEqual(['TRAIN']);
  });
});
