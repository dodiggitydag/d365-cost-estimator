import { describe, expect, it } from 'vitest';
import { computeEstimate } from '../../src/engine';
import type { EstimatorConfig } from '../../src/engine/types';
import { bundledCatalogs, latestCatalog } from '../../src/model/catalogs';
import { defaultConfig, effectiveConfig, type ConfigOverrides } from '../../src/model/config';
import { configProblems, overridesProblems } from '../../src/model/configCheck';
import { newEstimate } from '../../src/model/estimate';
import { configOverridesSchema } from '../../src/model/schemas';

// The cross-reference validator: every kind of reference one config section makes to
// another, each broken in turn. All of these pass their section's schema, which is
// why they used to reach the engine and throw there.

const MISSING = 'price.that.does.not.exist';

/** The bundled defaults with one thing changed. */
function broken(change: (config: EstimatorConfig) => void): EstimatorConfig {
  const config = defaultConfig();
  change(config);
  return config;
}

describe('configProblems', () => {
  it('finds nothing wrong with the bundled defaults, on every bundled catalog', () => {
    for (const catalog of bundledCatalogs()) {
      expect(configProblems(effectiveConfig(null, catalog.version)), catalog.version).toEqual([]);
    }
  });

  const cases: { kind: string; change: (c: EstimatorConfig) => void; says: string[] }[] = [
    {
      kind: "a license type's priceId",
      change: (c) => {
        c.licenses.types.find((t) => t.id === 'erpFull')!.priceId = MISSING;
      },
      says: ['License type “erpFull”', MISSING, 'not in Prices'],
    },
    {
      kind: "an environment type's componentPriceIds",
      change: (c) => {
        c.environments.find((e) => e.id === 'PROD')!.componentPriceIds.push(MISSING);
      },
      says: ['Environment type “PROD”', MISSING],
    },
    {
      kind: "a storage billing pool's priceId",
      change: (c) => {
        c.licenses.billingPools![0].priceId = MISSING;
      },
      says: [`Storage billing pool “${defaultConfig().licenses.billingPools![0].id}”`, MISSING],
    },
    {
      kind: 'the Copilot Studio packPriceId',
      change: (c) => {
        c.licenses.copilot.packPriceId = MISSING;
      },
      says: ['Copilot Studio pack', 'packPriceId', MISSING],
    },
    {
      kind: "a commerce tier's priceId",
      change: (c) => {
        c.commerce.tiers[0].priceId = MISSING;
      },
      says: [`Commerce tier “${defaultConfig().commerce.tiers[0].id}”`, MISSING],
    },
    {
      kind: "a commerce tier's overagePriceId",
      change: (c) => {
        c.commerce.tiers[1].overagePriceId = MISSING;
      },
      says: [`Commerce tier “${defaultConfig().commerce.tiers[1].id}” (overage)`, MISSING],
    },
    {
      kind: "a Commerce Scale Unit's priceId",
      change: (c) => {
        c.commerce.scaleUnits[0].priceId = MISSING;
      },
      says: [`Commerce Scale Unit “${defaultConfig().commerce.scaleUnits[0].id}”`, MISSING],
    },
    {
      kind: 'the commerce ratingsReviewsPriceId',
      change: (c) => {
        c.commerce.ratingsReviewsPriceId = MISSING;
      },
      says: ['Ratings & Reviews', MISSING],
    },
    {
      kind: "a scheduling rule's envTypeId",
      change: (c) => {
        c.rules[0].envTypeId = 'NOPE';
      },
      says: [`Scheduling rule “${defaultConfig().rules[0].id}”`, '“NOPE”', 'Environment plan'],
    },
  ];

  for (const { kind, change, says } of cases) {
    it(`reports ${kind} that points at nothing`, () => {
      const config = broken(change);
      // The point of the validator: each section still passes its own schema.
      const { pricing: _pricing, ...sections } = config;
      expect(configOverridesSchema.safeParse(sections).success).toBe(true);

      const problems = configProblems(config);
      expect(problems).toHaveLength(1);
      for (const fragment of says) expect(problems[0]).toContain(fragment);
    });
  }

  it('reports every problem, not just the first', () => {
    const config = broken((c) => {
      c.licenses.types[0].priceId = MISSING;
      c.licenses.types[1].priceId = MISSING;
      c.rules[0].envTypeId = 'NOPE';
    });
    expect(configProblems(config)).toHaveLength(3);
  });

  it('blockingOnly keeps what the engine throws on and drops what it only ignores', () => {
    // Startup uses this: a rule for a removed environment type is ignored by the
    // engine, so it must not cost a user their saved customizations.
    const config = broken((c) => {
      c.licenses.types[0].priceId = MISSING;
      c.rules[0].envTypeId = 'NOPE';
    });
    const blocking = configProblems(config, { blockingOnly: true });
    expect(blocking).toHaveLength(1);
    expect(blocking[0]).toContain(MISSING);
    expect(() => computeEstimate(newEstimate(defaultConfig()), broken((c) => {
      c.rules[0].envTypeId = 'NOPE';
    }))).not.toThrow();
  });

  it('accepts a license type with no price and a billing pool that is never billed', () => {
    const config = broken((c) => {
      delete c.licenses.types[0].priceId;
      delete c.licenses.billingPools![0].priceId;
    });
    expect(configProblems(config)).toEqual([]);
  });

  it('checks overagePriceIds only when they are what storage is billed from', () => {
    // With billing pools declared the per-pool ids are never looked up.
    const unused = broken((c) => {
      c.licenses.overagePriceIds.fscmData = MISSING;
    });
    expect(configProblems(unused)).toEqual([]);

    // Overrides saved before the pools merged have no billingPools: the ids are live.
    const live = broken((c) => {
      delete c.licenses.billingPools;
      c.licenses.overagePriceIds.fscmData = MISSING;
    });
    expect(configProblems(live)).toHaveLength(1);
    expect(configProblems(live)[0]).toContain('Storage overage for pool “fscmData”');
  });

  it('accepts a reference to a price the user added', () => {
    const config = broken((c) => {
      c.pricing.entries.push({ ...c.pricing.entries[0], id: MISSING });
      c.licenses.types[0].priceId = MISSING;
    });
    expect(configProblems(config)).toEqual([]);
  });
});

describe('overridesProblems', () => {
  const dangling = (): ConfigOverrides => {
    const licenses = defaultConfig().licenses;
    licenses.types.find((t) => t.id === 'erpFull')!.priceId = MISSING;
    return { licenses };
  };

  it('is what stands between a dangling override and an engine that throws', () => {
    const overrides = dangling();
    // The reproduction: schema-valid, and the default estimate has 100 erpFull users.
    expect(configOverridesSchema.safeParse(overrides).success).toBe(true);
    const config = effectiveConfig(overrides);
    expect(() => computeEstimate(newEstimate(config), config)).toThrow(/Unknown price id/);

    expect(overridesProblems(overrides)).toHaveLength(1);
    expect(overridesProblems(overrides)[0]).toContain(MISSING);
  });

  it('has nothing to say about no overrides', () => {
    expect(overridesProblems(null)).toEqual([]);
    expect(overridesProblems({})).toEqual([]);
  });

  it('checks the config the pinned estimate is priced on', () => {
    const [oldest] = bundledCatalogs();
    expect(oldest.version).not.toBe(latestCatalog().version);
    expect(overridesProblems(dangling(), oldest.version)).toHaveLength(1);
    // A price the user added on top of that catalog is a real entry: no problem.
    const added: ConfigOverrides = {
      ...dangling(),
      pricing: {
        ...structuredClone(oldest),
        entries: [...structuredClone(oldest.entries), { ...oldest.entries[0], id: MISSING }],
      },
    };
    expect(overridesProblems(added, oldest.version)).toEqual([]);
    expect(overridesProblems(added)).toEqual([]);
  });
});
