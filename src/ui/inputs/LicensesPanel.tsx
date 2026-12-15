import { useState, type ReactNode } from 'react';
import { useStore } from '../store';
import {
  chosenIn,
  groupCount,
  licenseGroups,
  licenseRows,
  listPriceHint,
  stepSummary,
  withChoice,
} from './licenseGroups';
import { monthLabel, parseYearMonth, stepCostMode, subscriptionStartMonth } from '../../engine';
import type { LicenseCostMode, LicenseStep } from '../../engine/types';

/**
 * One group of license rows, collapsed until it is used. Open state is the user's
 * once the panel is on screen: a group does not snap shut when its last count is
 * cleared mid-edit.
 */
function LicenseGroupRows({
  name,
  counted,
  defaultOpen,
  children,
}: {
  name: string;
  counted: number;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="license-group"
      open={open}
      onToggle={(ev) => setOpen(ev.currentTarget.open)}
    >
      <summary>
        {name}
        {counted > 0 && <span className="badge">{counted.toLocaleString('en-US')}</span>}
      </summary>
      {children}
    </details>
  );
}

export function LicensesPanel() {
  const estimate = useStore((s) => s.estimate);
  const config = useStore((s) => s.config);
  const update = useStore((s) => s.update);

  const start = subscriptionStartMonth(estimate);
  const calendarStart = parseYearMonth(estimate.startYearMonth);

  const groups = licenseGroups(config.licenses.types, estimate.licenseSteps);
  const firstNamed = groups.findIndex((g) => g.name !== null);
  const anyCounted = (step: LicenseStep) => groups.some((g) => groupCount(g, step) > 0);

  const priceOf = (id: string | undefined) => config.pricing.entries.find((e) => e.id === id);
  const dollars = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  const patchStep = (index: number, patch: Partial<LicenseStep>) =>
    update((e) => ({
      ...e,
      licenseSteps: e.licenseSteps.map((s2, i) => (i === index ? { ...s2, ...patch } : s2)),
    }));

  return (
    <details className="section">
      <summary>Licenses &amp; users</summary>
      <div className="body">
        <p className="help">
          User counts drive storage entitlements and Copilot Studio credits even when the
          subscription cost is a negotiated total. Open a group to count its licenses;
          hover a name for what it covers. Each numbered step is the license position from
          its month until the next step begins. Steps let counts change over time (e.g.
          pilot users at month 1, everyone at go-live) and also set when billing starts —
          the first step with users. To buy later, add a zero-count step at month 1. Each
          step prices its own subscriptions: a negotiated net monthly total (discount
          already applied) or list prices from the catalog.
        </p>
        {estimate.licenseSteps.map((step, si) => {
          const mode = stepCostMode(estimate, step);
          const setMode = (m: LicenseCostMode) => patchStep(si, { costMode: m });
          const summary = stepSummary(step, mode, config.licenses.types, config.pricing.entries);
          return (
            <div className="license-step" key={si}>
              <div className="license-step-head">
                <span className="license-step-title">Step {si + 1}</span>
                <label htmlFor={`license-step-from-${si}`}>From month</label>
                <input
                  id={`license-step-from-${si}`}
                  type="number"
                  min={1}
                  value={step.fromMonth}
                  onChange={(ev) =>
                    patchStep(si, { fromMonth: parseInt(ev.target.value) || 1 })
                  }
                />
                {calendarStart && (
                  <span className="license-step-when">
                    {monthLabel(step.fromMonth, calendarStart)}
                  </span>
                )}
                <span className="license-step-summary">
                  {summary.licenses > 0
                    ? `${summary.licenses.toLocaleString('en-US')} licenses`
                    : 'no licenses yet'}
                  {(summary.licenses > 0 || summary.monthly > 0) &&
                    ` · ${dollars(summary.monthly)}/mo ${summary.negotiated ? 'negotiated' : 'at list'}`}
                </span>
                {estimate.licenseSteps.length > 1 && (
                  <button
                    className="small danger"
                    title="Remove this count step"
                    onClick={() =>
                      update((e) => ({
                        ...e,
                        licenseSteps: e.licenseSteps.filter((_, i) => i !== si),
                      }))
                    }
                  >
                    ✕
                  </button>
                )}
              </div>
              <div className="license-step-body">
              {groups.map((group, gi) => {
                const rows = licenseRows(group).map((row) => {
                  if (row.kind === 'choice') {
                    // One tenant license sold at alternative prices: a pick, not a
                    // count box per alternative.
                    const chosen = chosenIn(row.types, step);
                    return (
                      <div className="row" key={row.name}>
                        <label title={(row.types.find((t) => t.id === chosen) ?? row.types[0]).notes}>
                          {row.name}
                        </label>
                        <select
                          aria-label={row.name}
                          value={chosen}
                          onChange={(ev) =>
                            patchStep(si, {
                              counts: withChoice(step.counts, row.types, ev.target.value),
                            })
                          }
                        >
                          <option value="">not licensed</option>
                          {row.types.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label} · {listPriceHint(priceOf(t.priceId))}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  }
                  const lt = row.type;
                  return (
                    <div className="row" key={lt.id}>
                      <label title={lt.notes}>{lt.label}</label>
                      <input
                        type="number"
                        min={0}
                        aria-label={lt.label}
                        value={step.counts[lt.id] ?? 0}
                        onChange={(ev) =>
                          patchStep(si, {
                            counts: {
                              ...step.counts,
                              [lt.id]: Math.max(0, parseInt(ev.target.value) || 0),
                            },
                          })
                        }
                      />
                      <span className="muted">{listPriceHint(priceOf(lt.priceId))}</span>
                    </div>
                  );
                });
                if (group.name === null) return rows;
                const counted = groupCount(group, step);
                return (
                  <LicenseGroupRows
                    // Remounted per estimate, so each one opens the groups it uses.
                    key={`${estimate.meta.createdAt}:${group.name}`}
                    name={group.name}
                    counted={counted}
                    // With nothing counted anywhere, the first group is the way in.
                    defaultOpen={counted > 0 || (gi === firstNamed && !anyCounted(step))}
                  >
                    {rows}
                  </LicenseGroupRows>
                );
              })}
              <div className="row">
                <label>Subscription cost</label>
                <select
                  value={mode.kind}
                  onChange={(ev) =>
                    setMode(
                      ev.target.value === 'listPrices'
                        ? { kind: 'listPrices' }
                        : {
                            kind: 'lumpSum',
                            monthlyTotal: mode.kind === 'lumpSum' ? mode.monthlyTotal : 0,
                          },
                    )
                  }
                >
                  <option value="lumpSum">negotiated monthly total</option>
                  <option value="listPrices">compute from list prices</option>
                </select>
              </div>
              {mode.kind === 'lumpSum' && (
                <div className="row">
                  <label>Negotiated monthly license cost</label>
                  <input
                    type="number"
                    min={0}
                    value={mode.monthlyTotal}
                    onChange={(ev) =>
                      setMode({
                        kind: 'lumpSum',
                        monthlyTotal: Math.max(0, parseFloat(ev.target.value) || 0),
                      })
                    }
                  />
                  <span className="muted">net of discounts — one number for this step</span>
                </div>
              )}
              </div>
            </div>
          );
        })}
        <button
          className="small"
          title="Add a step so user counts or the negotiated total change over time (e.g. pilot users first, everyone at go-live)"
          onClick={() =>
            update((e) => {
              const last = e.licenseSteps[e.licenseSteps.length - 1];
              return {
                ...e,
                licenseSteps: [
                  ...e.licenseSteps,
                  {
                    fromMonth: (last?.fromMonth ?? 0) + 6,
                    counts: { ...last?.counts },
                    costMode: last ? stepCostMode(e, last) : e.licenseCostMode,
                  },
                ],
              };
            })
          }
        >
          + license step
        </button>

        <div className="row" style={{ marginTop: 10 }}>
          <label>Subscriptions start</label>
          <span className="badge">
            month {start}
            {calendarStart ? ` (${monthLabel(start, calendarStart)})` : ''}
          </span>
          <span className="muted">first count step with users or a negotiated total</span>
        </div>
        {/* The license itself is the Customer Insights pick in each step. This older
            switch only adds storage entitlement, so it shows only where an estimate
            already has it on, and can be switched off there. */}
        {estimate.customerInsightsAddon && (
          <div className="row">
            <label htmlFor="ci-extra-storage">Customer Insights extra storage</label>
            <input
              id="ci-extra-storage"
              type="checkbox"
              checked
              onChange={() => update((e) => ({ ...e, customerInsightsAddon: false }))}
            />
            <span className="muted">
              +15 data / +20 file GB of Dataverse entitlement, set in an older estimate.
              It is not the license: pick that under Customer Engagement. Untick to remove.
            </span>
          </div>
        )}
      </div>
    </details>
  );
}
