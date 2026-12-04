import { describe, expect, it } from 'vitest';
import type { GridOverride } from '../../src/engine/types';
import { applyCellState, revertOverride, ruleActive } from '../../src/ui/grid/overrides';

const other: GridOverride = { envInstanceId: 'uat', month: 3, active: true };

describe('ruleActive', () => {
  it('reads the rule-derived state from ruleIds, whatever the override says', () => {
    expect(ruleActive({ ruleIds: ['prod-before-golive'] })).toBe(true);
    expect(ruleActive({ ruleIds: [] })).toBe(false);
  });
});

describe('applyCellState', () => {
  it('stores an override that disagrees with the rule', () => {
    // Rule says on, user switches off.
    expect(applyCellState([other], 'prod', 7, false, true)).toEqual([
      other,
      { envInstanceId: 'prod', month: 7, active: false },
    ]);
    // No rule (off), user switches on.
    expect(applyCellState([other], 'prod', 7, true, false)).toEqual([
      other,
      { envInstanceId: 'prod', month: 7, active: true },
    ]);
  });

  it('does not store an override equal to the rule value', () => {
    const before = [other];
    expect(applyCellState(before, 'prod', 7, true, true)).toBe(before);
    expect(applyCellState(before, 'prod', 7, false, false)).toBe(before);
  });

  it('removes the override when a cell is set back to the rule value', () => {
    const off: GridOverride = { envInstanceId: 'prod', month: 7, active: false };
    expect(applyCellState([off, other], 'prod', 7, true, true)).toEqual([other]);
    const on: GridOverride = { envInstanceId: 'prod', month: 7, active: true };
    expect(applyCellState([other, on], 'prod', 7, false, false)).toEqual([other]);
  });

  it('is net-neutral for the two toggles a double-click fires', () => {
    // Rule-scheduled cell: off, then back on.
    let list: GridOverride[] = [other];
    list = applyCellState(list, 'prod', 7, false, true);
    list = applyCellState(list, 'prod', 7, true, true);
    expect(list).toEqual([other]);

    // Unscheduled cell: on, then back off.
    list = applyCellState(list, 'prod', 40, true, false);
    list = applyCellState(list, 'prod', 40, false, false);
    expect(list).toEqual([other]);

    // A genuine override survives a double-click on it (cleared, then set again).
    const off: GridOverride = { envInstanceId: 'prod', month: 7, active: false };
    list = applyCellState([off], 'prod', 7, true, true);
    list = applyCellState(list, 'prod', 7, false, true);
    expect(list).toEqual([off]);
  });

  it('replaces rather than duplicates an existing override', () => {
    const off: GridOverride = { envInstanceId: 'prod', month: 7, active: false };
    // Same value again: nothing to do, same array back.
    const same = [off, other];
    expect(applyCellState(same, 'prod', 7, false, true)).toBe(same);
    // Duplicates in an older file collapse to the one value asked for.
    const stale: GridOverride = { envInstanceId: 'prod', month: 7, active: true };
    expect(applyCellState([off, other, stale], 'prod', 7, false, true)).toEqual([other, off]);
  });

  it('only touches the cell it is given', () => {
    const list = applyCellState([other], 'uat', 4, false, true);
    expect(list).toEqual([other, { envInstanceId: 'uat', month: 4, active: false }]);
    expect(applyCellState(list, 'prod', 3, true, true)).toBe(list);
  });
});

describe('revertOverride', () => {
  it('drops the override for that cell only', () => {
    const off: GridOverride = { envInstanceId: 'prod', month: 7, active: false };
    expect(revertOverride([off, other], 'prod', 7)).toEqual([other]);
  });

  it('returns the same array when the cell has no override', () => {
    const list = [other];
    expect(revertOverride(list, 'prod', 7)).toBe(list);
    expect(revertOverride(list, 'uat', 4)).toBe(list);
  });
});
