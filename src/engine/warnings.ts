import type { Estimate, EstimatorConfig, InputWarning } from './types';

type Section = InputWarning['section'];

const quote = (s: string) => `“${s}”`;
const num = (n: number) => n.toLocaleString('en-US');

/** Rows sharing an id, in first-seen order; ids that occur once are left out. */
function duplicates<T extends { id: string }>(rows: T[]): [string, T[]][] {
  const byId = new Map<string, T[]>();
  for (const row of rows) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
  return [...byId].filter(([, group]) => group.length > 1);
}

/**
 * Inputs the schema accepts but the engine cannot use as written. Like the schedule
 * warnings, every case here is silent everywhere else: the row prices at $0, or two
 * rows behave as one. The estimate schema cannot be tightened to reject them (saved
 * files must keep opening), so reporting them is the only defence — they mostly
 * arrive in hand-written or generated JSON, which never passes through the UI's
 * dropdowns and id generators.
 */
export function inputWarnings(estimate: Estimate, config: EstimatorConfig): InputWarning[] {
  const warnings: InputWarning[] = [];
  const horizon = estimate.horizonMonths;

  // Duplicate ids: every edit and removal is keyed by id, so two rows with one id
  // cannot be changed apart (and for environments only one of them is scheduled).
  const EDIT_BOTH = 'so editing or removing one changes them all';
  const FIX_ID = 'Give each its own id in the estimate JSON, or remove them and add them again.';
  const reportDuplicates = <T extends { id: string }>(
    rows: T[],
    what: string,
    label: (row: T) => string,
    section: Section,
    effect = EDIT_BOTH,
    fix = FIX_ID,
  ) => {
    for (const [id, group] of duplicates(rows)) {
      warnings.push({
        kind: 'duplicate-id',
        section,
        rowId: id,
        message: `${what} ${group.map((r) => quote(label(r))).join(', ')} share the id ${quote(id)}, ${effect}. ${fix}`,
      });
    }
  };
  const named = (row: { id: string; name: string }) => row.name.trim() || row.id;

  reportDuplicates(estimate.rollouts, 'Rollouts', named, 'rollouts');
  for (const rollout of estimate.rollouts) {
    reportDuplicates(rollout.phases, `${named(rollout)}: phases`, named, 'rollouts');
  }

  // A license id the catalog does not know is skipped by pricing, storage
  // entitlement and Copilot entitlement alike — a typo makes those users free.
  const knownLicenses = new Set(config.licenses.types.map((t) => t.id));
  const unknownLicenses = new Map<string, string[]>();
  for (const step of estimate.licenseSteps) {
    for (const [id, count] of Object.entries(step.counts)) {
      if (count <= 0 || knownLicenses.has(id)) continue;
      unknownLicenses.set(id, [
        ...(unknownLicenses.get(id) ?? []),
        `${num(count)} from month ${step.fromMonth}`,
      ]);
    }
  }
  for (const [id, uses] of unknownLicenses) {
    warnings.push({
      kind: 'unknown-license',
      section: 'licenses',
      rowId: id,
      message: `License id ${quote(id)} (${uses.join(', ')}) is not a license type in the catalog, so those users are not priced and bring no storage or Copilot Studio entitlement. Correct the id in the estimate JSON — the catalog has: ${[...knownLicenses].join(', ')}.`,
    });
  }
  for (const step of estimate.licenseSteps) {
    if (step.fromMonth <= horizon) continue;
    warnings.push({
      kind: 'past-horizon',
      section: 'licenses',
      message: `The license step from month ${step.fromMonth} starts past the ${horizon}-month horizon, so it never takes effect. Move it inside the horizon, extend the horizon, or delete the step.`,
    });
  }

  // Windowed rows that carry a real amount but can never be active. Rows at zero
  // are skipped: a $0 placeholder is how an item is switched off on purpose.
  const reportWindow = (
    row: { id: string; fromMonth: number; toMonth: number },
    what: string,
    section: Section,
    consequence: string,
  ) => {
    if (row.fromMonth > row.toMonth) {
      warnings.push({
        kind: 'inverted-window',
        section,
        rowId: row.id,
        message: `${what} runs month ${row.fromMonth} → ${row.toMonth}, so it ends before it starts and ${consequence}. Set its To month at or after its From month.`,
      });
    } else if (row.fromMonth > horizon) {
      warnings.push({
        kind: 'past-horizon',
        section,
        rowId: row.id,
        message: `${what} starts at month ${row.fromMonth}, past the ${horizon}-month horizon, so it ${consequence}. Move it inside the horizon or extend the horizon.`,
      });
    }
  };

  reportDuplicates(estimate.copilotAgents, 'Copilot agents', named, 'copilot');
  for (const agent of estimate.copilotAgents) {
    if (agent.creditsPerMonth <= 0) continue;
    reportWindow(
      agent,
      `Copilot agent ${quote(named(agent))} (${num(agent.creditsPerMonth)} credits/mo)`,
      'copilot',
      'consumes no credits',
    );
  }

  for (const step of estimate.commerceSteps) {
    if (step.fromMonth <= horizon) continue;
    warnings.push({
      kind: 'past-horizon',
      section: 'commerce',
      message: `The Commerce volume step from month ${step.fromMonth} (${num(step.transactionsPerMonth)} transactions/mo) starts past the ${horizon}-month horizon, so it never takes effect. Move it inside the horizon, extend the horizon, or delete the step.`,
    });
  }
  const csuLabel = (row: { id: string; tier: string; count: number }) =>
    `${row.id} (${row.count} × ${row.tier})`;
  reportDuplicates(
    estimate.commerceScaleUnits,
    'Commerce Scale Unit rows',
    csuLabel,
    'commerce',
  );
  const knownTiers = config.commerce.scaleUnits.map((s) => s.id);
  for (const row of estimate.commerceScaleUnits) {
    if (row.count <= 0) continue;
    const what = `Commerce Scale Unit row ${quote(row.id)} (${row.count} × ${row.tier})`;
    if (!knownTiers.includes(row.tier)) {
      warnings.push({
        kind: 'unknown-scale-unit-tier',
        section: 'commerce',
        rowId: row.id,
        message: `${what} uses the tier ${quote(row.tier)}, which is not in the catalog, so it costs nothing. Pick its tier again in the Commerce panel — the catalog has: ${knownTiers.join(', ')}.`,
      });
    }
    reportWindow(row, what, 'commerce', 'costs nothing');
  }

  reportDuplicates(
    estimate.environments,
    'Environments',
    named,
    'environments',
    'so only one of them is used — the rest are ignored and cost nothing',
    'Give each its own id in the estimate JSON.',
  );

  reportDuplicates(estimate.customItems, 'Cost items', named, 'items');
  for (const item of estimate.customItems) {
    if (item.monthlyAmount <= 0) continue;
    reportWindow(item, `Cost item ${quote(named(item))}`, 'items', 'costs nothing');
  }

  return warnings;
}
