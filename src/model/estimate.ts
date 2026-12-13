import timelineJson from '../catalog/timeline.default.json';
import type {
  CustomCostItem,
  Estimate,
  EstimatorConfig,
  PricingCatalog,
  Rollout,
  StarterAnchor,
  StarterItem,
} from '../engine/types';
import { deriveInstances, goLiveMonth, ruleGeneratedInstanceIds } from '../engine/schedule';

const ADO_PRICING_URL =
  'https://azure.microsoft.com/pricing/details/devops/azure-devops-services/';

/**
 * Catalog price, or 0 when a config override has dropped the entry. Seeding must
 * never throw: a missing price would otherwise lock the user out of starting a
 * fresh estimate.
 */
function priceOrZero(pricing: PricingCatalog, id: string): number {
  return pricing.entries.find((e) => e.id === id)?.value ?? 0;
}

/**
 * Tenant tooling rows every project needs, seeded into `customItems` so a fresh
 * estimate carries them. Amounts are computed once here from the catalog and the
 * default team/agent counts, then belong to the user — they are ordinary editable
 * rows and do NOT track the inputs afterwards. Rows that used to be off by
 * default are seeded at $0, which bills nothing until sized.
 */
function seededItems(config: EstimatorConfig, estimate: Estimate): CustomCostItem[] {
  const { pricing } = config;
  const horizon = estimate.horizonMonths;
  const firstGoLive = Math.min(...estimate.rollouts.map(goLiveMonth));
  const seats = estimate.team.functionalConsultants + estimate.team.solutionArchitects;
  const basic = priceOrZero(pricing, 'ado.basic');
  const testPlans = priceOrZero(pricing, 'ado.testPlans');
  const agent = priceOrZero(pricing, 'ado.pipelines');
  return [
    {
      id: 'ado-basic',
      name: 'Azure DevOps Basic licenses (consulting team)',
      category: 'payg-ms',
      monthlyAmount: seats * basic,
      fromMonth: 1,
      toMonth: horizon,
      sourceUrl: ADO_PRICING_URL,
      notes: `${seats} consulting seats × $${basic}/user/mo. First 5 users are free — assumed used by the client's own team.`,
    },
    {
      id: 'ado-agents',
      name: 'Microsoft-hosted Azure DevOps agents',
      category: 'payg-ms',
      monthlyAmount: estimate.team.hostedAgents * agent,
      fromMonth: 1,
      toMonth: horizon,
      sourceUrl: ADO_PRICING_URL,
      notes: `${estimate.team.hostedAgents} parallel jobs × $${agent}/mo. One Microsoft-hosted parallel job is free for private projects — deduct it if that applies.`,
    },
    {
      id: 'ado-artifacts',
      name: 'Azure DevOps artifact storage',
      category: 'payg-ms',
      monthlyAmount: priceOrZero(pricing, 'ado.artifacts'),
      fromMonth: 1,
      toMonth: horizon,
      sourceUrl: ADO_PRICING_URL,
    },
    {
      id: 'ado-test-plans',
      name: 'Azure DevOps Test Plans licenses',
      category: 'payg-ms',
      monthlyAmount: 0,
      fromMonth: 1,
      toMonth: firstGoLive,
      sourceUrl: ADO_PRICING_URL,
      notes: `Off by default. ${seats} consulting seats × $${testPlans}/user/mo = $${seats * testPlans}/mo if the project uses Test Plans.`,
    },
    {
      id: 'azure-integration',
      name: 'Azure Integration Services (Logic Apps / Functions)',
      category: 'payg-ms',
      monthlyAmount: 0,
      fromMonth: 1,
      toMonth: horizon,
      sourceUrl: 'https://azure.microsoft.com/pricing/details/logic-apps/',
      notes: `Off by default. About $${priceOrZero(pricing, 'azure.integration')}/mo for light workloads — size it for the interfaces in scope.`,
    },
    {
      id: 'example-fabric',
      name: 'Fabric capacity (example — replace with your sizing)',
      category: 'payg-ms',
      monthlyAmount: 0,
      fromMonth: 1,
      toMonth: horizon,
      sourceUrl: 'https://azure.microsoft.com/pricing/details/microsoft-fabric/',
      notes: 'Reserved capacity example. Set the monthly amount for your F-SKU.',
    },
  ];
}

/**
 * The organization's starter items (Settings → Starter cost items) as estimate rows,
 * merged into the built-in ones: a starter item whose id matches a built-in row
 * replaces it in place (so an organization can ship its own Fabric sizing, say);
 * the rest are appended in the order given. Month anchors resolve against the new
 * estimate's timeline and are clamped to the horizon, so a starter item can never
 * make a fresh estimate invalid.
 */
function withStarterItems(
  builtIn: CustomCostItem[],
  starters: StarterItem[],
  estimate: Estimate,
): CustomCostItem[] {
  if (starters.length === 0) return builtIn;
  const horizon = estimate.horizonMonths;
  const firstGoLive = Math.min(...estimate.rollouts.map(goLiveMonth));
  const month = (anchor: StarterAnchor): number => {
    const m =
      anchor === 'projectStart'
        ? 1
        : anchor === 'goLive'
          ? firstGoLive
          : anchor === 'horizon'
            ? horizon
            : anchor;
    return Math.min(Math.max(1, Math.floor(m)), horizon);
  };
  const rows = new Map<string, CustomCostItem>();
  for (const s of starters) {
    const fromMonth = month(s.from ?? 'projectStart');
    const toMonth = Math.max(fromMonth, month(s.to ?? 'horizon'));
    const row: CustomCostItem = {
      id: s.id,
      name: s.name,
      category: s.category,
      monthlyAmount: s.monthlyAmount,
      fromMonth,
      toMonth,
    };
    if (s.sourceUrl) row.sourceUrl = s.sourceUrl;
    if (s.notes) row.notes = s.notes;
    rows.set(s.id, row);
  }
  const merged = builtIn.map((item) => {
    const replacement = rows.get(item.id);
    if (!replacement) return item;
    rows.delete(item.id);
    return replacement;
  });
  return [...merged, ...rows.values()];
}

/** Immutable single-item update for id-keyed lists — shared by the input panels. */
export function patchById<T extends { id: string }>(
  arr: T[],
  id: string,
  patch: Partial<T>,
): T[] {
  return arr.map((x) => (x.id === id ? { ...x, ...patch } : x));
}

/**
 * First of `make(start)`, `make(start + 1)`, … that is not already taken. Ids built
 * from a row count repeat after a deletion (`rollout-1, rollout-3` → a second
 * `rollout-3`), and every edit and removal is keyed by id, so the two rows would
 * then change together.
 */
export function nextFreeId(
  taken: Iterable<string>,
  make: (n: number) => string,
  start = 1,
): { id: string; n: number } {
  const used = new Set(taken);
  let n = Math.max(1, Math.floor(start));
  while (used.has(make(n))) n++;
  return { id: make(n), n };
}

export function newEstimate(config: EstimatorConfig): Estimate {
  const timeline = structuredClone(timelineJson) as {
    horizonMonths: number;
    rollouts: Rollout[];
  };
  const estimate: Estimate = {
    schemaVersion: 1,
    meta: {
      name: '',
      createdAt: new Date().toISOString(),
      catalogVersion: config.pricing.version,
    },
    horizonMonths: timeline.horizonMonths,
    rollouts: timeline.rollouts,
    team: {
      concurrentDevs: 4,
      functionalConsultants: 3,
      solutionArchitects: 1,
      hostedAgents: 2,
    },
    licenseSteps: [
      {
        fromMonth: 1,
        counts: {
          erpPremium: 0,
          erpFull: 100,
          commerce: 0,
          cePremium: 0,
          ceEnterprise: 0,
          csProfessional: 0,
          attach: 0,
          activity: 0,
          teamMember: 0,
          device: 0,
        },
        costMode: { kind: 'listPrices' },
      },
    ],
    // List prices by default so entered counts cost something immediately; a
    // negotiated total is set per step (Licenses panel). This is the fallback for
    // steps that carry no costMode of their own.
    licenseCostMode: { kind: 'listPrices' },
    // Cowork is on nearly every deal now, so the line is pre-seeded at zero
    // credits (costs nothing until sized) the way the Fabric item below is.
    copilotAgents: [
      {
        id: 'm365-copilot-cowork',
        name: 'M365 Copilot Cowork (assume 10,000 credits/user/mo — set your usage)',
        creditsPerMonth: 0,
        fromMonth: goLiveMonth(timeline.rollouts[0]),
        toMonth: timeline.horizonMonths,
      },
    ],
    copilotPacksOwned: 0,
    customerInsightsAddon: false,
    // Commerce is off until a volume step is added; empty inputs cost nothing.
    commerceSteps: [],
    commerceScaleUnits: [],
    commerceRatingsReviews: false,
    environments: [],
    disabledEnvIds: [],
    // Filled in below, once the estimate object exists to derive amounts from.
    customItems: [],
    gridOverrides: [],
    settings: {
      prodLeadMonths: 2,
      // Zero by default: growth is client-specific and should never inflate an
      // estimate silently. Set it per pool in the Environments panel.
      prodGrowthGBPerYear: { fscmData: 0, fscmFile: 0, dvData: 0, dvFile: 0 },
      devHoursPerMonth: 130,
    },
  };
  return {
    ...estimate,
    customItems: withStarterItems(
      seededItems(config, estimate),
      config.starterItems ?? [],
      estimate,
    ),
  };
}

/**
 * Estimates saved while "other cost items" were built-in toggles carry a
 * `standardItems` map. Convert the enabled ones into custom items at the amount
 * they used to compute to, so an old estimate opens with the same total instead of
 * silently losing those lines. Dropping the map makes this a one-time conversion.
 */
export function migrateStandardItems(
  estimate: Estimate,
  config: EstimatorConfig,
): Estimate {
  const legacy = estimate.standardItems;
  if (!legacy || Object.keys(legacy).length === 0) return estimate;

  const { pricing } = config;
  const seats = estimate.team.functionalConsultants + estimate.team.solutionArchitects;
  const horizon = estimate.horizonMonths;
  const firstGoLive = Math.min(...estimate.rollouts.map(goLiveMonth));
  // The retired amounts, verbatim. ado.pipelines used to be one $120 line covering
  // three parallel jobs; it is now priced per agent, hence the × 3. A file pinned to
  // a catalog from before that change still reads the flat price, which already is
  // the whole line.
  const pipelines = pricing.entries.find((e) => e.id === 'ado.pipelines');
  const pipelineJobs = pipelines?.unit === 'agent/mo' ? 3 : 1;
  const retired: Record<string, { id: string; name: string; amount: number; to: number }> = {
    azdoBasic: {
      id: 'ado-basic',
      name: 'Azure DevOps Basic licenses (consulting team)',
      amount: seats * priceOrZero(pricing, 'ado.basic'),
      to: horizon,
    },
    azdoTestPlans: {
      id: 'ado-test-plans',
      name: 'Azure DevOps Test Plans licenses',
      amount: seats * priceOrZero(pricing, 'ado.testPlans'),
      to: firstGoLive,
    },
    azdoPipelines: {
      id: 'ado-agents',
      name: 'Microsoft-hosted Azure DevOps agents',
      amount: pipelineJobs * (pipelines?.value ?? 0),
      to: horizon,
    },
    azdoArtifacts: {
      id: 'ado-artifacts',
      name: 'Azure DevOps artifact storage',
      amount: priceOrZero(pricing, 'ado.artifacts'),
      to: horizon,
    },
    azureIntegration: {
      id: 'azure-integration',
      name: 'Azure Integration Services (Logic Apps / Functions)',
      amount: priceOrZero(pricing, 'azure.integration'),
      to: horizon,
    },
  };

  const taken = new Set(estimate.customItems.map((i) => i.id));
  const converted: CustomCostItem[] = [];
  for (const [key, settings] of Object.entries(legacy)) {
    const def = retired[key];
    if (!def || !settings.enabled || taken.has(def.id)) continue;
    converted.push({
      id: def.id,
      name: def.name,
      category: 'payg-ms',
      monthlyAmount: def.amount,
      fromMonth: settings.fromMonth ?? 1,
      toMonth: settings.toMonth ?? def.to,
      sourceUrl: ADO_PRICING_URL,
      notes: 'Converted from a built-in item when these became editable rows.',
    });
  }

  const { standardItems: _dropped, ...rest } = estimate;
  return { ...rest, customItems: [...estimate.customItems, ...converted] };
}

/**
 * Append a rollout cloned from the SbD template, starting the month after the latest
 * go-live anchor (Prepare, else the last phase) of any existing rollout, or at month 1
 * when no rollout has a phase left — the UI allows deleting every phase. Operate
 * phases are deliberately not the anchor: they run to the horizon, and a wave that
 * started after one would begin past the end of the estimate.
 */
export function addRollout(estimate: Estimate): Estimate {
  const anchorEnds = estimate.rollouts.flatMap((r) => {
    const anchor = r.phases.find((p) => p.kind === 'prepare') ?? r.phases[r.phases.length - 1];
    return anchor ? [anchor.startMonth + anchor.lengthMonths] : [];
  });
  const start = anchorEnds.length > 0 ? Math.max(...anchorEnds) : 1;
  const { id, n } = nextFreeId(
    estimate.rollouts.map((r) => r.id),
    (k) => `rollout-${k}`,
    estimate.rollouts.length + 1,
  );
  const rollout: Rollout = {
    id,
    name: `Rollout ${n}`,
    phases: [
      { id: `${id}-implement`, kind: 'implement', name: 'Implement', startMonth: start, lengthMonths: 4 },
      { id: `${id}-prepare`, kind: 'prepare', name: 'Prepare', startMonth: start + 4, lengthMonths: 2 },
      { id: `${id}-operate`, kind: 'operate', name: 'Operate', startMonth: start + 6, lengthMonths: Math.max(1, estimate.horizonMonths - (start + 6) + 1) },
    ],
  };
  return { ...estimate, rollouts: [...estimate.rollouts, rollout] };
}

/** Append a blank custom phase under an id no other phase of the rollout uses. */
export function addPhase(rollout: Rollout): Rollout {
  const { id } = nextFreeId(
    rollout.phases.map((p) => p.id),
    (k) => `${rollout.id}-p${k}`,
    rollout.phases.length + 1,
  );
  return {
    ...rollout,
    phases: [
      ...rollout.phases,
      { id, kind: 'custom', name: 'New phase', startMonth: 1, lengthMonths: 1 },
    ],
  };
}

/**
 * Add a user-defined instance of an environment type. Numbering continues from the
 * instances of that type already in the plan ("Developer 5 (added)" after four rule
 * DEVs), skipping any id in use: a saved entry, a rule-generated id, or a disabled
 * id — the last would be filtered straight back out and the add would do nothing.
 */
export function addEnvInstance(
  estimate: Estimate,
  config: EstimatorConfig,
  typeId: string,
): Estimate {
  const envType = config.environments.find((t) => t.id === typeId);
  if (!envType) return estimate;
  const ofType = deriveInstances(estimate, config).filter((i) => i.typeId === typeId);
  const { id, n } = nextFreeId(
    [
      ...estimate.environments.map((e) => e.id),
      ...ruleGeneratedInstanceIds(estimate, config),
      ...estimate.disabledEnvIds,
    ],
    (k) => `${typeId}-x${k}`,
    ofType.length + 1,
  );
  return {
    ...estimate,
    environments: [
      ...estimate.environments,
      { id, typeId, name: `${envType.label} ${n} (added)` },
    ],
  };
}

/**
 * Take an instance out of the plan. An id the rules generate would simply come back
 * if its entry were deleted, so it is disabled instead (keeping its entry, and with
 * it the storage and name edits, for a later restore); anything else is deleted
 * outright. Which case applies is read from the rules, not from the stored
 * `fromRule` flag: generated and hand-written files often save PROD or DEV01
 * without the flag, and trusting it made Remove delete the entry, lose its
 * customizations and leave the regenerated row on screen.
 */
export function removeEnvInstance(
  estimate: Estimate,
  config: EstimatorConfig,
  instanceId: string,
): Estimate {
  const regenerates = ruleGeneratedInstanceIds(estimate, config).has(instanceId);
  return {
    ...estimate,
    disabledEnvIds:
      regenerates && !estimate.disabledEnvIds.includes(instanceId)
        ? [...estimate.disabledEnvIds, instanceId]
        : estimate.disabledEnvIds,
    environments: regenerates
      ? estimate.environments
      : estimate.environments.filter((x) => x.id !== instanceId),
    gridOverrides: estimate.gridOverrides.filter((o) => o.envInstanceId !== instanceId),
  };
}
