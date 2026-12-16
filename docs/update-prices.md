# Updating prices from a new Microsoft licensing guide

Microsoft revises the Dynamics 365, Power Platform, and Copilot Studio licensing guides
regularly (https://www.microsoft.com/licensing/docs/view/Licensing-Guides). This procedure
keeps the pricing catalog current. It is deliberately written so you can hand it, plus the
new guide PDFs, to an AI assistant (Claude, Copilot, etc.) and review the diff it produces.

## Procedure

1. **Get the latest guides** (all three PDFs):
   - **Dynamics 365 Licensing Guide** — per-user license prices and entitlement tables
   - **Power Platform Licensing Guide** — Power Platform entitlements
   - **Microsoft Copilot Studio Licensing Guide** — the Copilot Studio capacity pack
     (credits per pack, pack price, pay-as-you-go rate) **and the Dataverse capacity
     add-on prices**, which moved here from the Power Platform guide (as of the
     August 2026 edition)

   Plus the Azure DevOps pricing page for the AzDO entries.

   Note: some prices are **no longer printed in any guide** (observed August 2026 and
   still true in the September and December 2026 editions: attach, Team Members,
   Operations Activity/Device, and the Operations database/file
   storage add-ons). For those, check the product pricing pages
   (microsoft.com/en-us/dynamics-365/products/*/pricing), then fall back to the CSP price
   sheet as described below. Watch out for subscription add-on vs pay-as-you-go meter
   prices for the same capacity (e.g. Dataverse File is $2/GB as an add-on but $2.40/GB on
   the meter) — this catalog uses the subscription add-on prices.

   Only bump an entry's `asOf` when its price was actually re-confirmed in this pass. A
   price the guides do not print keeps the date of the NCE sheet or pricing page it was
   last checked against, so the catalog shows which numbers are stale (December 2026:
   the NCE sheet on hand was still the 2026-08-24 snapshot, so those entries stayed at
   2026-09-01). The app reads those dates: its banner states how many prices were last
   verified more than 12 months ago and lists them, so a date bumped without a check
   hides a stale price from every user.

### Announced future prices

A guide sometimes prints the current price with a dated footnote for the next one.
Precedent, December 2026: the Copilot Studio capacity pack is printed as $200 with
"Effective January 1, 2027, the price will increase to $250". Estimates built on this
catalog are priced months ahead, so the catalog took the **future** price. Enter such
a price like this:

- `value`: the announced price.
- `asOf`: the date you checked it, as for every other entry (2026-12-01 in the
  precedent). **`asOf` is always the date checked, never an effective date.** A future
  `asOf` claims a verification that has not happened, and `npm run validate:catalog`
  rejects an `asOf` later than the month the catalog is named for.
- `effectiveFrom`: the date the price takes effect (`"2027-01-01"`). It must be later
  than `asOf`. Leave the field out of every price that is already in effect.
- `notes`: the current price and the footnote, quoted.

Until that date the app's banner counts the entry as an announced price not yet in
effect, and the explain drawer and the Excel Assumptions sheet show the effective date
beside it. When a later refresh re-confirms the price after it has taken effect, the
new catalog drops `effectiveFrom`; the published catalog is left as it is.

If the effective date is more than a few months out, keep the current price instead and
record the announced one in `notes`.

### Fallback: the NCE (CSP) price sheet

Microsoft reissues a commercial NCE price list to partners monthly. It carries every SKU
whose price the guides have stopped printing, so it is the authority of last resort. Use
the **`ERP Price`** column (Estimated Retail Price) — never `UnitPrice`, which is partner
cost, and never any margin or discount column: those are not list prices and must not
enter this catalog.

Term normalization matters, because the sheet has three rows per SKU and this catalog
stores the **annual-term list price per month**:

| Sheet row | What it is | Convert with |
|---|---|---|
| `TermDuration P1M` | monthly commitment, carries a **20% uplift** | `ERP Price / 1.2` |
| `TermDuration P1Y`, `BillingPlan Annual` | annual term paid up front — the true list | `ERP Price / 12` |
| `TermDuration P1Y`, `BillingPlan Monthly` | annual term paid monthly, **5% uplift** | `ERP Price / 12 / 1.05` |

Derive from the P1M row and confirm against the P1Y/Annual row; they should agree. Worked
example (August 2026): Dynamics 365 Finance is $252.00 at P1M and $2,520.00 at P1Y/Annual
— $252 / 1.2 = $210 and $2,520 / 12 = $210, so the catalog value is $210. The same check
across the catalog in August 2026 confirmed fourteen entries and corrected one
(Operations – Device was $75; the sheet shows $102 P1M and $1,020 P1Y, i.e. $85).

Two gotchas: SKU titles use an en dash in "Operations – Activity"/"– Device", so match on
a wildcard rather than a literal hyphen; and some products share one catalog entry
because they list at one price (`license.attach` is the $30 Finance / SCM / Commerce /
Project Operations / Human Resources attach; `license.ceAttach` is the $20 Sales /
Customer Service / Field Service attach; `license.ceDevice` is the $160 device license
for the same three apps). When one of them diverges, give it its own id rather than
changing what the shared one means. The three ids `license.cePremium`,
`license.ceEnterprise` and `license.csProfessional` are legacy combined rows that old
estimates still count: keep carrying them forward at the Sales Premium, Sales Enterprise
and Sales Professional prices.

Azure and Azure DevOps items (`env.appInsights`, `env.devVm`, `ado.*`,
`azure.integration`) are **not** in this sheet — they stay sourced from the Azure pricing
pages, and the tier/add-on environment fees stay $0 (sandbox add-ons are no longer sold
by tier; see below).

### Azure and Azure DevOps entries

The Azure pricing pages are rendered by script and hard to read reliably, so confirm
these against the **Azure Retail Prices API**, which is public and needs no sign-in:
`https://prices.azure.com/api/retail/prices?$filter=...`. It rate-limits (HTTP 429)
after a dozen or so calls; wait and retry. Filters that return what each entry needs:

| Entry | Filter | Read off |
|---|---|---|
| `ado.basic`, `ado.testPlans`, `ado.pipelines`, `ado.artifacts` | `serviceName eq 'Azure DevOps'` | Basic User, Test Plans Standard User, Microsoft-hosted CI/CD Concurrent Job, Artifacts Standard Data Stored (tiered per GB) |
| `env.appInsights` | `serviceName eq 'Log Analytics' and armRegionName eq 'eastus'` | Analytics Logs Data Ingestion, per GB |
| `env.devVm` | `serviceName eq 'Virtual Machines' and armRegionName eq 'eastus' and armSkuName eq 'Standard_D4s_v5'`, plus `serviceName eq 'Storage' and meterName eq 'P20 LRS Disk'` | the Windows hourly rate and the disk's monthly price |
| `azure.integration` | `serviceName eq 'Logic Apps' and armRegionName eq 'eastus'` | Consumption Standard and Enterprise Connector Actions |

Three of these are estimates, not prices: `env.appInsights`, `env.devVm` and
`azure.integration` are a monthly allowance built on a rate. Re-confirm the rate, restate
in `notes` what the allowance buys at it, and change the value only when the rate has
moved enough to make the allowance wrong. Each response row carries `effectiveStartDate`,
so a rate that has not changed since the last check is quick to see.

The two sandbox fees (`env.addonTier2`, `env.perfTier`) stay at $0 and are not prices to
refresh. Operations sandbox add-ons are no longer sold by tier: in the unified admin
experience an environment is created from available storage capacity, not a purchased
slot (Microsoft Learn, "Elastic compute for finance and operations apps"). The tier
survives only as a sizing shorthand for an environment's storage demand, which is where
the estimate costs it. The NCE sheet may still list "Dynamics 365 Operations - Sandbox
Tier N" SKUs and the licensing guide may still describe the add-ons, for customers on
older Lifecycle Services agreements: do not enter those prices as defaults. The ids stay
so that a customization on one of them keeps working.

Precedent, 2026-12-15: these seven and the two sandbox fees had last been checked on
2025-02-01 and the app's banner listed them as stale. Every rate was unchanged, so no
value moved, and the dates and
notes were corrected in catalog 2026-12 in place: nothing a saved estimate is priced on
changed. A re-check that changes a value belongs in a new catalog.

### Customer Engagement and Power Apps entries

Each Customer Engagement app has its own license id and price id (added to catalog
2026-12 on 2026-12-13): Sales, Customer Service and Contact Center by edition, Field Service and its
Contractor license, Project Operations, and Customer Insights (per tenant, unit `mo`).
Prices come from the "Entitlements" table that heads each app's section of the Dynamics
365 Licensing Guide; Power Apps Premium, its 2,000-seat price and the per app
pay-as-you-go meter come from the Power Apps overview table of the Power Platform
Licensing Guide. Three things to check on every refresh:

- **Entitlements live in `licenses.json`, not here.** The per-user Dataverse accrual
  ("Accrued/USL" rows) goes in each type's `accrualGB`, and the per-tenant defaults go in
  `tenantBases`. Read both off "Default subscription capacity included per tenant" in
  the Dynamics 365 guide and "Dataverse default and accrued subscription capacity
  entitlements" in the Power Platform guide. Changing an entitlement moves the total of
  every saved estimate that counts that license, because `licenses.json` is not
  versioned the way prices are: say so in the commit message.
- **Not printed in the guides**: Customer Insights attach and the Sales / Customer
  Service / Field Service device license (NCE sheet only), and the $20 attach price,
  which the guide states only in a footnote to "Base and Attach licensing".
- **Deliberately not entered**: Microsoft Relationship Sales (variable pricing), the
  Contact Center add-ons for Customer Service Enterprise (Customer Service Premium is
  that bundle), Customer Insights capacity packs, Customer Voice, Sales Insights, Human
  Resources, Power Automate and Power Pages. The Power Apps per app subscription reached
  end of sale in January 2026. Add an id for one of these when an estimate needs it.

### Commerce entries

The `commerce.*` and `license.commerce` entries come from the Dynamics 365 Licensing
Guide's "Additional Dynamics 365 Commerce applications, add-ons and capacities" section,
cross-checked against the NCE sheet (SKU titles: "Dynamics 365 e-Commerce Tier N Band M"
— all six bands of a tier share one price, so the catalog keeps one entry per tier;
"Dynamics 365 Commerce Scale Unit Basic/Standard/Premium - Cloud"; "Dynamics 365
Commerce Ratings and Reviews"). Two Commerce-specific gotchas:

- **Ratings and Reviews has no annual-term row** on the NCE sheet (observed Aug 2026:
  P1M only, $900). The catalog's $750 is derived via the standard /1.2 convention and
  the entry's `notes` say so — replace with the published figure if one appears.
- **The tier/band transaction quantities are not prices** — they live in
  `src/catalog/commerce.json` (`includedTransactionsPerMonth`, `overageUnitTransactions`
  per band, CSU device counts). When a new guide changes the "Number of monthly
  transactions per SKU" table, update that file too, not just the pricing catalog.
- **Headless Commerce is unpriced and unmodeled.** The September 2026 guide added
  Dynamics 365 Headless Commerce (GA) with two add-on SKUs — `Headless import` and
  `Headless orchestration`, each 30,000 retail transactions/month plus one Commerce
  Scale Unit – Cloud, overage 5,000/month, enforced annually in aggregate. Microsoft
  prints no price for either, and neither appears on the 2026-08-24 NCE sheet, so
  `commerce.headlessImport` / `commerce.headlessOrchestration` sit at $0 as documented
  placeholders. They are **not referenced by `commerce.json`**, so the engine does not
  price them and they never reach the UI. Next refresh: check the NCE sheet for the
  SKUs; if they list, set the values and wire the tier/overage mechanics into
  `commerce.json` and the engine before charging for them. Related: the same edition
  notes that Operations – Order Lines does **not** entitle the retail transaction
  tables or retail order processing workflows — those need the Headless add-ons.
  December 2026: still no price in the guide. The Commerce pricing page
  (microsoft.com/en-us/dynamics-365/products/commerce/pricing, checked 2026-12-01) now
  lists one "headless add on" at $4,200 per tenant/month, paid yearly, without saying
  which of the two SKUs it is, so both entries stay at $0. The same edition adds usage
  terms (orchestration capacity can also cover imports; an annual average of 50
  supporting API calls per transaction and 20 lines per imported transaction) —
  recorded in the entries' `notes`.

2. **Locate each catalog entry in the guide.** Open the newest
   `src/catalog/pricing.v<YYYY-MM>.json` (the folder keeps every catalog ever
   published; work from the highest version). Every entry has a `guideSection` naming
   the table or heading it came from. For each entry, find the current value in the new
   guide.

3. **Produce a diff for review** before changing anything:

   | id | label | old | new | guide section | notes |
   |----|-------|-----|-----|---------------|-------|

   Also list anything in the guide's storage/Copilot sections that has **no catalog
   match** (new SKUs, changed entitlement mechanics) — those may need `licenses.json`
   changes, not just price edits.

4. **Check the entitlement tables too** (`src/catalog/licenses.json`): tenant base GB per
   pool, per-license accrual GB, Copilot credits per user, credits per pack. These change
   less often than prices but matter more when they do. Same for
   `src/catalog/commerce.json`: the e-Commerce tier/band transaction matrices and Scale
   Unit device entitlements.

5. **Write the new catalog as a new file**: copy the newest `pricing.v<old>.json` to
   `pricing.vYYYY-MM.json` (year-month of the new guide) and update `version`, `asOf`
   (top level and per re-confirmed entry), values, and `sourceUrl`s. Adding the file is
   the whole code change: `src/model/catalogs.ts` bundles every `pricing.v*.json` it
   finds and treats the highest `version` as the latest, so there is no import to edit.

   **Never delete or edit a published catalog.** Every catalog that has shipped stays
   in `src/catalog/` unchanged, because a saved estimate is priced on the catalog its
   `meta.catalogVersion` names (see "What happens to saved estimates" below). Deleting
   one would silently reprice every estimate saved on it; editing one would change
   their totals without a trace. A mistake found in a published catalog is corrected
   in the next one.

   Rules the test suite enforces for every bundled catalog: the file is named
   `pricing.v<version>.json`, `version` is `YYYY-MM` and unique, every entry validates
   and carries no key the schema does not know, and every price id that
   `licenses.json`, `environments.json` and `commerce.json` reference resolves. You may
   add ids. Do not drop an id those files still reference.

   Then run `npm run gen:cowork`. It sets `meta.catalogVersion` in the Cowork skill's
   reference estimates (`cowork/skills/d365-cost-estimate/references/*.estimate.json`)
   and the latest version quoted in `estimate-schema.md` to the new catalog, so
   estimates the skill generates open on the latest prices without a reprice prompt. It
   also rewrites `references/catalog-changes.md`, the price differences the skill reports
   when it reprices an old estimate. `npm test` fails until this has been run. Then
   change the catalog version the reprice eval expects
   (`evals/reprice-old-estimate/graders/catalog-latest.md` and `tells-user.md`, including
   the quoted price change if it moved); `tests/skill-reprice.test.ts` fails until you do.
   A new catalog changes what the skill ships, so bump the plugin version too (see
   "Distribution channels" in `../CLAUDE.md`). If a price the skill's prose quotes changed
   (Azure DevOps seats and agents, credits per pack), edit that prose by hand: see the
   sync table in [../cowork/README.md](../cowork/README.md).

   Leave `samples/*.estimate.json` alone. Each is pinned to the catalog it was written
   with and `tests/samples.test.ts` holds its totals to hand-checked figures; like any
   saved estimate, a sample keeps its prices until someone reprices it.

6. **Validate and test**:

   ```
   npm run validate:catalog
   npm test
   npm run build
   npm run verify
   ```

7. **Record it**: note the change in the commit message (e.g. "pricing 2026-04: F&SCM
   data add-on 40→38, Copilot pack 200→180").

## What happens to saved estimates

A price refresh does not move a saved total. Each estimate records the catalog it is
priced on in `meta.catalogVersion`:

- A **new** estimate is priced on the latest catalog.
- An estimate **reopened later** (Open JSON, or the browser's autosave) stays on the
  catalog it names: the same prices and the same total as the day it was saved. A
  banner says which catalog that is, that a newer one is bundled, the total on each
  with the difference, and (expandable) every price that differs between the two.
- **Reprice to <latest>** in that banner moves the estimate to the latest catalog.
  Nothing else in the estimate changes; Save JSON afterwards to keep it. Tell
  stakeholders when you do this: the total moved because of prices, not scope.
- A price id that only a newer catalog has (a product added after the estimate was
  saved) is taken from the latest catalog, so an old estimate can use a newer feature
  without being repriced and no price lookup can come up empty.
- An estimate that names a catalog this build does not carry (hand-written, or saved
  by a newer build) is priced on the latest, with a notice naming the unknown version
  and a button that accepts the latest.
- The Excel export states the catalog the numbers were priced on (Inputs sheet).
- Price customizations made in Settings apply on top of whichever catalog the estimate
  is on, entry by entry: see [customize.md](customize.md).

One caveat about history: `pricing.v2026-08.json` was amended in place twice before
this rule existed (Operations – Device $75 → $85, pipelines repriced per agent, the
Commerce entries added). The bundled file is its final state, so an estimate saved on
the first few days of 2026-08 opens on the corrected values.

`pricing.v2026-12.json` carries the one exception made since: on 2026-12-13 the
Customer Engagement and Power Apps price ids were added to it in place, by the owner's
decision, to avoid a second catalog built from the same December guides. Only ids were
added. No entry published on 2026-12-01 changed, so no saved total moved. Adding ids
that nothing priced before is the only in-place change that is safe, and it is still
an exception: the rule for a refresh stands.

## Ground rules for AI-assisted updates

- Values come **only** from the official guide/pricing pages — never from memory.
- Every changed entry must keep a resolvable `sourceUrl` and an accurate `guideSection`.
- If a guide section moved or was renamed, update `guideSection` so the next update can
  find it.
- When unsure whether a guide row matches a catalog entry, flag it in the diff rather
  than guessing.
