import { z } from 'zod';

/**
 * Integer with zod 3 semantics (a plain Number.isInteger test). zod 4's own `.int()`
 * also rejects integers beyond Number.MAX_SAFE_INTEGER, which zod 3 accepted, and the
 * month/count inputs do not cap what a user can type, so a saved estimate may hold one.
 * Narrowing that would reject previously valid files (see CLAUDE.md), so every integer
 * field goes through this helper instead.
 */
const int = () => z.number().refine(Number.isInteger, { error: 'Expected an integer' });

const storagePoolId = z.enum(['fscmData', 'fscmFile', 'dvData', 'dvFile', 'dvLog']);

const storageGB = z.object({
  fscmData: z.number().nonnegative().optional(),
  fscmFile: z.number().nonnegative().optional(),
  dvData: z.number().nonnegative().optional(),
  dvFile: z.number().nonnegative().optional(),
  dvLog: z.number().nonnegative().optional(),
});

export const priceEntrySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  value: z.number().nonnegative(),
  currency: z.literal('USD'),
  unit: z.enum(['user/mo', 'env/mo', 'GB/mo', 'pack', 'mo', 'device/mo', 'agent/mo']),
  sourceUrl: z.url(),
  guideSection: z.string().optional(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // Optional: only an announced price entered ahead of its effective date carries it.
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().optional(),
});

export const pricingCatalogSchema = z.object({
  version: z.string().min(1),
  asOf: z.string(),
  sourceUrl: z.url(),
  entries: z.array(priceEntrySchema).superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (const e of entries) {
      if (seen.has(e.id)) ctx.addIssue({ code: 'custom', message: `Duplicate price id: ${e.id}` });
      seen.add(e.id);
    }
  }),
  // The bundled catalogs carry refresh notes; declared so an override built from one
  // keeps them instead of having zod strip the key.
  notes: z.string().optional(),
});

export const licenseCatalogSchema = z.object({
  types: z.array(
    z.object({
      id: z.string().min(1),
      label: z.string().min(1),
      priceId: z.string().optional(),
      accrualGB: storageGB,
      copilotCreditsPerUser: z.number().nonnegative().optional(),
      // Optional so license catalogs saved before grouping existed still parse.
      group: z.string().min(1).optional(),
      legacy: z.boolean().optional(),
      choice: z.string().min(1).optional(),
      notes: z.string().optional(),
    }),
  ),
  tenantBases: z.array(
    z.object({
      id: z.string(),
      ifAnyOf: z.array(z.string()),
      gb: storageGB,
      notes: z.string().optional(),
    }),
  ),
  addons: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      gb: storageGB,
      notes: z.string().optional(),
    }),
  ),
  overagePriceIds: z.record(z.string(), z.string()),
  // Optional so config-overrides saved before pools merged still parse.
  billingPools: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        pools: z.array(storagePoolId).min(1),
        priceId: z.string().optional(),
        notes: z.string().optional(),
      }),
    )
    .optional(),
  copilot: z.object({
    creditsPerPack: z.number().positive(),
    packPriceId: z.string(),
  }),
});

export const environmentTypeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  componentPriceIds: z.array(z.string()),
  defaultStorageGB: storageGB,
  prodGrowthApplies: z.boolean().optional(),
  mirrorsProdByDefault: z.boolean().optional(),
  allowMultiple: z.boolean().optional(),
  optional: z.boolean().optional(),
});

const anchorOffsetSchema = z.union([
  int(),
  z.object({
    setting: z.literal('prodLeadMonths'),
    negate: z.boolean().optional(),
  }),
]);

const anchorSchema = z.union([
  z.object({
    phaseKind: z.enum(['initiate', 'implement', 'prepare', 'operate', 'custom']),
    edge: z.enum(['start', 'end']),
    offsetMonths: anchorOffsetSchema.optional(),
  }),
  z.object({
    event: z.enum(['goLive', 'projectStart', 'horizonEnd']),
    offsetMonths: anchorOffsetSchema.optional(),
  }),
]);

export const scheduleRuleSchema = z.object({
  id: z.string().min(1),
  envTypeId: z.string().min(1),
  from: anchorSchema,
  to: anchorSchema,
  count: z
    .union([int().positive(), z.object({ input: z.literal('concurrentDevs') })])
    .optional(),
  appliesTo: z.enum(['all', 'firstInstance']).optional(),
  scope: z.enum(['perRollout', 'firstRollout']).optional(),
  rationale: z.string().min(1),
});

export const commerceCatalogSchema = z
  .object({
    bandUpperBoundsAOV: z.array(z.number().positive()).min(1),
    bandLabels: z.array(z.string().min(1)).min(2),
    tiers: z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          priceId: z.string().min(1),
          overagePriceId: z.string().min(1),
          includedTransactionsPerMonth: z.array(z.number().positive()),
          overageUnitTransactions: z.array(z.number().positive()),
        }),
      )
      .min(1),
    scaleUnits: z.array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        priceId: z.string().min(1),
        devices: z.number().positive(),
      }),
    ),
    ratingsReviewsPriceId: z.string().min(1),
    notes: z.string().optional(),
  })
  .superRefine((c, ctx) => {
    const bands = c.bandUpperBoundsAOV.length + 1;
    if (c.bandLabels.length !== bands) {
      ctx.addIssue({ code: 'custom', message: `bandLabels needs ${bands} entries (bounds + 1)` });
    }
    for (let i = 1; i < c.bandUpperBoundsAOV.length; i++) {
      if (c.bandUpperBoundsAOV[i] <= c.bandUpperBoundsAOV[i - 1]) {
        ctx.addIssue({ code: 'custom', message: 'bandUpperBoundsAOV must be strictly ascending' });
      }
    }
    for (const t of c.tiers) {
      if (t.includedTransactionsPerMonth.length !== bands) {
        ctx.addIssue({ code: 'custom', message: `${t.id}: includedTransactionsPerMonth needs ${bands} entries` });
      }
      if (t.overageUnitTransactions.length !== bands) {
        ctx.addIssue({ code: 'custom', message: `${t.id}: overageUnitTransactions needs ${bands} entries` });
      }
      // Higher AOV band = fewer included transactions; a non-decreasing pair is a data typo.
      for (let i = 1; i < t.includedTransactionsPerMonth.length; i++) {
        if (t.includedTransactionsPerMonth[i] >= t.includedTransactionsPerMonth[i - 1]) {
          ctx.addIssue({ code: 'custom', message: `${t.id}: included transactions must decrease across bands` });
        }
      }
    }
  });

const starterAnchorSchema = z.union([
  z.number().int().min(1),
  z.enum(['projectStart', 'goLive', 'horizon']),
]);

export const starterItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(['licensing-ms', 'payg-ms', 'isv', 'custom']),
  monthlyAmount: z.number().nonnegative(),
  from: starterAnchorSchema.optional(),
  to: starterAnchorSchema.optional(),
  sourceUrl: z.string().optional(),
  notes: z.string().optional(),
});

export const starterItemsSchema = z.array(starterItemSchema).superRefine((items, ctx) => {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      ctx.addIssue({ code: 'custom', message: `${item.id}: starter item ids must be unique` });
    }
    seen.add(item.id);
  }
});

export const configOverridesSchema = z.object({
  pricing: pricingCatalogSchema.optional(),
  licenses: licenseCatalogSchema.optional(),
  environments: z.array(environmentTypeSchema).optional(),
  rules: z.array(scheduleRuleSchema).optional(),
  // Optional so config-overrides saved before Commerce support existed still parse.
  commerce: commerceCatalogSchema.optional(),
  // Optional so config-overrides saved before starter items existed still parse.
  starterItems: starterItemsSchema.optional(),
});

const licenseCostModeSchema = z.union([
  z.object({ kind: z.literal('listPrices') }),
  z.object({ kind: z.literal('lumpSum'), monthlyTotal: z.number().nonnegative() }),
]);

export const estimateSchema = z.object({
  schemaVersion: z.literal(1),
  meta: z.object({
    name: z.string(),
    createdAt: z.string(),
    catalogVersion: z.string(),
  }),
  horizonMonths: int().min(1).max(60),
  startYearMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  rollouts: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      phases: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(['initiate', 'implement', 'prepare', 'operate', 'custom']),
          name: z.string(),
          startMonth: int().min(1),
          lengthMonths: int().min(1),
        }),
      ),
      goLiveMonthOverride: int().min(1).optional(),
    }),
  ).min(1),
  team: z.object({
    concurrentDevs: int().nonnegative(),
    functionalConsultants: int().nonnegative(),
    solutionArchitects: int().nonnegative(),
    // default(2) keeps estimates saved before this field existed loadable
    hostedAgents: int().nonnegative().default(2),
  }),
  licenseSteps: z.array(
    z.object({
      fromMonth: int().min(1),
      counts: z.record(z.string(), z.number().nonnegative()),
      // optional: steps saved before per-step pricing existed fall back to licenseCostMode
      costMode: licenseCostModeSchema.optional(),
    }),
  ).min(1),
  // Estimate-level default, used by steps that carry no costMode of their own.
  licenseCostMode: licenseCostModeSchema,
  // Deprecated in favour of licenseSteps; kept optional so older files still parse.
  licenseStartMonth: int().min(1).optional(),
  copilotAgents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      creditsPerMonth: z.number().nonnegative(),
      fromMonth: int().min(1),
      toMonth: int().min(1),
    }),
  ),
  copilotPacksOwned: z.number().nonnegative(),
  customerInsightsAddon: z.boolean(),
  // default([]) keeps estimates saved before Commerce support existed loadable
  commerceSteps: z
    .array(
      z.object({
        fromMonth: int().min(1),
        transactionsPerMonth: z.number().nonnegative(),
        averageOrderValue: z.number().nonnegative(),
      }),
    )
    .default([]),
  // default([]) keeps estimates saved before Commerce support existed loadable
  commerceScaleUnits: z
    .array(
      z.object({
        id: z.string(),
        tier: z.string(),
        count: int().nonnegative(),
        fromMonth: int().min(1),
        toMonth: int().min(1),
      }),
    )
    .default([]),
  // default(false) keeps estimates saved before Commerce support existed loadable
  commerceRatingsReviews: z.boolean().default(false),
  environments: z.array(
    z.object({
      id: z.string(),
      typeId: z.string(),
      name: z.string(),
      storageSteps: z
        .array(z.object({ fromMonth: int().min(1), gb: storageGB }))
        .optional(),
      fromRule: z.boolean().optional(),
      mirrorProdStorage: z.boolean().optional(),
    }),
  ),
  // default([]) keeps estimates saved before this field existed loadable
  disabledEnvIds: z.array(z.string()).default([]),
  customItems: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      category: z.enum(['licensing-ms', 'payg-ms', 'isv', 'custom']),
      monthlyAmount: z.number().nonnegative(),
      fromMonth: int().min(1),
      toMonth: int().min(1),
      sourceUrl: z.string().optional(),
      notes: z.string().optional(),
    }),
  ),
  gridOverrides: z.array(
    z.object({
      envInstanceId: z.string(),
      month: int().min(1),
      active: z.boolean(),
    }),
  ),
  // Retired in favour of custom items; kept optional so older files still parse
  // (migrateStandardItems converts the enabled ones on load).
  standardItems: z
    .record(
      z.string(),
      z.object({
        enabled: z.boolean(),
        fromMonth: int().min(1).optional(),
        toMonth: int().min(1).optional(),
      }),
    )
    .optional(),
  settings: z.object({
    prodLeadMonths: int().nonnegative(),
    // default({}) keeps estimates saved before this field existed loadable
    prodGrowthGBPerYear: storageGB.default({}),
    // default(130) keeps estimates saved before this field existed loadable
    devHoursPerMonth: z.number().nonnegative().default(130),
  }),
});
