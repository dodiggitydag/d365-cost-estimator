import type { GridOverride, ScheduleCell } from '../../engine/types';

/**
 * What the rules alone produce for a cell, ignoring any override. `ruleIds` is filled
 * from the rule windows before overrides are applied, so it survives an override and
 * is the one place the rule-derived state can still be read from.
 */
export function ruleActive(cell: Pick<ScheduleCell, 'ruleIds'>): boolean {
  return cell.ruleIds.length > 0;
}

const isCell = (o: GridOverride, envInstanceId: string, month: number): boolean =>
  o.envInstanceId === envInstanceId && o.month === month;

/** Drop the override for one cell, so the rules decide it again. */
export function revertOverride(
  overrides: GridOverride[],
  envInstanceId: string,
  month: number,
): GridOverride[] {
  // Same array back when there is nothing to drop, so callers can skip a recompute.
  return overrides.some((o) => isCell(o, envInstanceId, month))
    ? overrides.filter((o) => !isCell(o, envInstanceId, month))
    : overrides;
}

/**
 * The override list after the user sets one cell on or off.
 *
 * An override is stored only where it disagrees with the rules. Setting a cell to the
 * value the rules already give it removes the override instead: a stored `active: true`
 * on a rule-scheduled month is invisible today but keeps the environment switched on
 * (and billed) after the phases move and the rule no longer covers that month. It is
 * also what makes a double-click, which toggles twice before it explains, net-neutral.
 */
export function applyCellState(
  overrides: GridOverride[],
  envInstanceId: string,
  month: number,
  active: boolean,
  ruleValue: boolean,
): GridOverride[] {
  if (active === ruleValue) return revertOverride(overrides, envInstanceId, month);
  // The engine applies overrides in order, so with duplicates (hand-edited or older
  // files) the last one is the one in force; only a single matching entry is a no-op.
  const current = overrides.filter((o) => isCell(o, envInstanceId, month));
  if (current.length === 1 && current[0].active === active) return overrides;
  return [
    ...overrides.filter((o) => !isCell(o, envInstanceId, month)),
    { envInstanceId, month, active },
  ];
}
