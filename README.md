# D365 F&SCM Cost Estimator

> **Budgetary estimate only.** This tool uses USD list prices, cited to the Microsoft
> Licensing Guides as of a stated date. Actual pricing varies by agreement (EA/CSP,
> discounts, region). It is not a quote, and this project is not affiliated with Microsoft.

Estimate the Microsoft cloud and licensing run-rate of a Dynamics 365 Finance & Supply
Chain implementation project — environments, storage entitlements and overage, user
subscriptions for Finance and Operations, every Customer Engagement app (Sales, Customer
Service, Contact Center, Field Service, Project Operations, Customer Insights) and Power
Apps, Commerce e-commerce tiers and Scale Units, Copilot Studio credits, Azure DevOps,
and your own custom cost items — over up to 60 months,
**with an explanation for every dollar**: the methodology rule that scheduled it, the
formula in words, and a citation to the licensing-guide price it came from.

## Use it

**Download [`estimator.html`](./estimator.html) and open it in a browser (Ctrl+O).**
That's the whole install: one self-contained file, no server, no build, no telemetry.
Your work autosaves in the browser and can be saved/opened as a JSON file.
Saved estimate files are backward-compatible by policy: every `.estimate.json` ever
exported will open in every future version (enforced by `tests/compat.test.ts`).

**Want to see a filled-in estimate first?** Download one of the examples in
[`samples/`](./samples) and load it with **Open JSON**:

| Sample | What it shows |
| --- | --- |
| [`manufacturer-single-rollout.estimate.json`](./samples/manufacturer-single-rollout.estimate.json) | One rollout priced from list prices: license counts that ramp, the default environment plan, a calendar start date, storage overage during the build |
| [`phased-two-wave.estimate.json`](./samples/phased-two-wave.estimate.json) | Two waves with a negotiated monthly total per license step, Production storage growth, an added Performance Testing environment, Training removed, grid overrides, Copilot Studio agents that need extra packs, an ISV and Fabric capacity |
| [`commerce-retailer.estimate.json`](./samples/commerce-retailer.estimate.json) | Commerce-led: e-commerce volume that moves through all three tiers, extra Scale Units, Ratings and Reviews, Device and Commerce licenses |

The organizations, the negotiated totals and the ISV, Fabric and Azure integration
amounts in them are made up; the Microsoft list prices are the catalog's. Each sample is
priced on the catalog it was written with, so once a newer catalog is bundled it opens
with the **Reprice** banner described below.

### Let an AI assistant build the estimate

The same intake skill ships two ways. It interviews you (or reads your discovery notes),
writes a `<Client>.estimate.json`, lists every assumption, and hands you `estimator.html`
to open it in.

#### Microsoft 365 Copilot Cowork

1. Clone this repo and build the skill zip (Windows PowerShell; no `npm install` needed):

   ```powershell
   .\cowork\build-skill-zip.ps1 -Public
   ```

   It writes `cowork\dist\d365-cost-estimate.zip`, which bundles the skill and `estimator.html`.
2. In Cowork: **Customize** → **Skills** → **Add ▾** → **Upload skill** → pick the zip.
3. To give it to your team: open the skill → **Share** → **Specific users in your organization**.

To update it, delete the old skill in Cowork before you upload the new zip. Cowork
treats a same-named upload as a new skill (`d365-cost-estimate-1`).

For more details check out [cowork/README.md](cowork/README.md).

#### Claude Code

```
/plugin install d365-cost-estimate --marketplace dodiggitydag/d365-cost-estimator
```

That one step needs Claude Code 2.1.275 or later. On older versions, run
`/plugin marketplace add dodiggitydag/d365-cost-estimator` first and then
`/plugin install d365-cost-estimate@d365-cost-estimator`. Then ask Claude to
"create a D365 estimate". Third-party marketplaces don't auto-update by default. Run
`claude plugin update d365-cost-estimate` (or turn on auto-update in `/plugin` →
Marketplaces) to pick up new versions.

## What it does

1. **Timeline** — phases follow Microsoft's Success by Design (Initiate → Implement →
   Prepare → Operate). Supports **multiple rollouts**, each with its own go-live. The
   **Rollout waves** section at the top of the page edits them one row per rollout and
   draws a Gantt underneath — one lane per rollout, bars coloured by phase kind, a green
   edge at each go-live — so overlapping waves of a phased deployment are visible at a
   glance.
2. **Rules + grid** — methodology rules derive when each environment (PROD, UAT, SIT,
   GOLD, MIG, DEMO, Hotfix, Training, one DEV per developer for design & development —
   the lead DEV box stands up in month 2 and runs for the life of the system) runs.
   Override any cell in the environment × month grid;
   overrides are visually flagged and reversible.
3. **Storage math** — tenant base + per-license entitlement accrual vs. the demand of
   active environments, overage billed monthly at add-on prices. F&SCM and Dataverse
   share one data pool and one file pool (Microsoft's merged capacity model), so demand
   and entitlement are summed across both before the overage is taken; each half still
   shows in the explanation. Production grows by a configurable GB/yr, and UAT (or any
   environment you tick) mirrors Production's size after go-live — the way a refreshed
   sandbox behaves in real life.
4. **Copilot Studio** — agents consume credits; entitled credits and packs already owned
   are netted out, and the shortfall is rounded up to whole packs.
5. **Commerce** — enter e-commerce transactions/month and average order value; the tool
   derives the AOV band and picks the cheapest e-Commerce tier + overage units per the
   Dynamics 365 Licensing Guide (each tier includes a cloud Commerce Scale Unit that also
   serves headless/API traffic). Extra Scale Units and Ratings & Reviews are one click.
6. **Explanations** — click any figure for the cost lines behind it, each with its
   formula, scheduling rationale, and price citation (source URL + guide section + as-of
   date).
7. **Exports** — a multi-sheet .xlsx (Inputs, Schedule, Worksheet, Report, By
   Environment, Assumptions with citations) and estimate JSON.

## Customize without rebuilding

Everything opinionated is data, editable in **Settings** inside the app:

- **Prices** — every number carries `sourceUrl`, `guideSection`, and `asOf` (the date it
  was last checked). Customized per entry: change one price and the rest keep following
  the bundled catalogs.
- **License types & entitlements** — per-user storage accrual, tenant bases, Copilot credits.
- **Environment plan** — types, methodology descriptions, cost components, default storage demand.
- **Scheduling rules** — when environments turn on/off relative to phases and go-live.
- **Commerce tiers & bands** — e-Commerce transaction entitlements per tier/band, Scale
  Unit sizes, add-on price refs.

Settings changes validate against a schema, apply live, persist in your browser, and can
be exported/imported as `config-overrides.json` to share with a team. If you prefer to
change the shipped defaults, edit `src/catalog/*.json` and rebuild.

See [docs/customize.md](docs/customize.md) and [docs/methodology.md](docs/methodology.md).
To add your own company's IP, prices, and discovery questions to the Cowork skill without
forking it, see [docs/extending.md](docs/extending.md).

## Updating prices when Microsoft publishes a new licensing guide

Follow [docs/update-prices.md](docs/update-prices.md) — it is written as a repeatable
procedure you can hand to an AI assistant along with the new guide: extract the values
named by each entry's `guideSection`, produce an old→new diff for review, add the result
as a new `src/catalog/pricing.v<YYYY-MM>.json`, run `npm run validate:catalog` and the
tests, rebuild.

Every published catalog stays bundled; none is ever edited or deleted. A saved estimate
is priced on the catalog it was saved with, so a refresh never moves its total silently:
when you reopen it, a banner shows the total on its own catalog and on the latest, lists
the prices that differ, and offers **Reprice**. The banner at the top of the app also
states how many prices were last verified more than 12 months ago.

## Develop

```
npm install
npm run dev            # local dev server
npm test               # unit + parity tests
npm run build          # typecheck + single-file build → estimator.html
npm run verify         # typecheck + tests + "is estimator.html a build of src/?"
npm run gen:cowork     # regenerate the Cowork skill's generated references
npm run hooks:install  # once per clone: run verify + the channel check before every git push
```

Stack: Vite, React 19, TypeScript (strict), Zustand, zod, Recharts, exceljs,
vite-plugin-singlefile. The calculation engine (`src/engine/`) is pure TypeScript with no
UI dependencies — every cost line it emits carries a `Trace` (price refs, rule ids,
formula in words), which is what the explanation UI renders. Tests in `tests/` include
schema validation of all catalog data, parity tests for the storage-entitlement math, and
tests for the whole-pack Copilot Studio math. The estimates in `samples/` are also
end-to-end fixtures: `tests/samples.test.ts` runs each through import, the engine and the
Excel export and compares the result with figures worked out by hand
(`tests/samples.expected.json`).

### Before you push

`estimator.html` is a committed build artifact, and there is no CI to notice when it
falls behind `src/`. Run this before pushing:

```
npm run verify
```

It type-checks, runs the tests, builds to a temporary directory (your `estimator.html`
is never touched), and fails with *"estimator.html is stale: run npm run build and commit
it"* if the committed file is not what the current source builds to. The build date in
the footer is the one difference it ignores.

To have git do it for you, run `npm run hooks:install` once in your clone. It sets
`core.hooksPath` to `scripts/hooks`, whose `pre-push` hook runs `npm run verify` and also
refuses the push while `estimator.html` has uncommitted changes. `git push --no-verify`
skips it for one push; `git config --local --unset core.hooksPath` removes it.

`npm test` also fails if a generated file in the Cowork skill's `references/` is out of
date (after a schema, catalog-id or price-catalog change): run `npm run gen:cowork`. See
[cowork/README.md](cowork/README.md).

## License

MIT — see [LICENSE](LICENSE).
