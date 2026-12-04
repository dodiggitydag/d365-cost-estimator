import type { CopilotMonth, CostLine, Estimate, EstimatorConfig } from './types';
import { cents, money, priceEntry } from './catalogUtil';
import { licenseCountsAt } from './storage';

/**
 * Whole packs needed to cover a credit shortfall. Packs are not sold in fractions,
 * so any remainder buys a full pack. The quotient is rounded to nine decimals first:
 * without that, fractional inputs (0.1 owned packs, a fractional per-user grant) can
 * leave an exact multiple at 2.0000000000000004 and bill a pack nobody needs.
 */
function wholePacks(shortfallCredits: number, creditsPerPack: number): number {
  if (shortfallCredits <= 0) return 0;
  return Math.ceil(Number((shortfallCredits / creditsPerPack).toFixed(9)));
}

/**
 * Copilot Studio credit math. Entitled credits and packs already owned are netted
 * against demand in credits, and only the shortfall is rounded up to whole packs:
 *   entitledCredits = Σ qualifying users × creditsPerUser
 *   additionalPacks = ROUNDUP(MAX(agent credits − entitledCredits − ownedPacks × creditsPerPack, 0) / creditsPerPack)
 *   cost            = additionalPacks × packPrice
 *
 * This deliberately departs from the source workbook, which rounded the gross demand
 * up and then subtracted a fractional entitlement, billing part-packs (2.6 packs for
 * 60,000 credits against 10,000 entitled). Packs are bought whole, so that figure
 * was not a purchasable quantity; every other formula still mirrors the workbook.
 * `packsRequired` and the fractional `entitledPacks` are kept for display only.
 */
export function computeCopilot(
  estimate: Estimate,
  config: EstimatorConfig,
): { months: CopilotMonth[]; lines: CostLine[] } {
  const months: CopilotMonth[] = [];
  const lines: CostLine[] = [];
  const { creditsPerPack, packPriceId } = config.licenses.copilot;
  const packPrice = priceEntry(config.pricing, packPriceId);

  for (let m = 1; m <= estimate.horizonMonths; m++) {
    const agents = estimate.copilotAgents.filter(
      (a) => a.fromMonth <= m && m <= a.toMonth,
    );
    const credits = agents.reduce((s, a) => s + a.creditsPerMonth, 0);
    if (credits === 0) continue;

    const counts = licenseCountsAt(estimate, m);
    let entitledCredits = 0;
    const entitledParts: Record<string, number> = {};
    for (const lt of config.licenses.types) {
      const per = lt.copilotCreditsPerUser ?? 0;
      const count = counts[lt.id] ?? 0;
      if (per > 0 && count > 0) {
        entitledCredits += per * count;
        entitledParts[`${lt.label}: ${count} × ${per}`] = per * count;
      }
    }

    const packsRequired = Math.ceil(credits / creditsPerPack);
    const entitledPacks = entitledCredits / creditsPerPack;
    const ownedCredits = estimate.copilotPacksOwned * creditsPerPack;
    const additionalPacks = wholePacks(
      credits - entitledCredits - ownedCredits,
      creditsPerPack,
    );
    const cost = cents(additionalPacks * packPrice.value);
    const entitledRounded = cents(entitledPacks);

    months.push({
      month: m,
      creditsNeeded: credits,
      packsRequired,
      entitledPacks,
      packsOwned: estimate.copilotPacksOwned,
      additionalPacks,
      cost,
    });

    if (cost > 0) {
      lines.push({
        id: `copilot.m${m}`,
        label: 'Copilot Studio message packs (additional)',
        category: 'licensing-ms',
        month: m,
        amount: cost,
        trace: {
          priceRefs: [packPriceId],
          formula:
            `ROUNDUP(MAX(${credits.toLocaleString()} credits − ${entitledCredits.toLocaleString()} entitled` +
            ` − ${estimate.copilotPacksOwned} owned × ${creditsPerPack.toLocaleString()}, 0)` +
            ` ÷ ${creditsPerPack.toLocaleString()}) = ${additionalPacks} whole ${additionalPacks === 1 ? 'pack' : 'packs'}` +
            ` × ${money(packPrice.value)} = ${money(cost)}`,
          inputs: {
            'agent credits/mo': credits,
            'entitled credits/mo': entitledCredits,
            'packs required (before entitlement)': packsRequired,
            'entitled packs': entitledRounded,
            'packs owned': estimate.copilotPacksOwned,
            'additional packs': additionalPacks,
            ...Object.fromEntries(
              agents.map((a) => [`agent: ${a.name}`, a.creditsPerMonth]),
            ),
            ...entitledParts,
          },
        },
      });
    }
  }
  return { months, lines };
}
