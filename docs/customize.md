# Customizing the estimator

This page covers the app. To add your organization's content to the Cowork skill (your
IP, prices, extra questions) without forking it, see [extending.md](extending.md).

Two ways, depending on whether you rebuild:

## 1. In the app (no rebuild)

Open **Settings**. Each section (Prices, License types & entitlements, Environment plan,
Scheduling rules, Commerce tiers & bands, Starter cost items) shows the effective JSON. Edit → **Validate &
apply**. Changes:

- apply immediately to the current estimate,
- persist in your browser (localStorage),
- can be **exported** as `config-overrides.json` and **imported** on another machine —
  this is how a team shares a house methodology without anyone rebuilding.

“Restore defaults” returns to the bundled catalog.

### How price customizations apply

Prices are customized **per entry**, the other four sections as a whole.

The Prices editor shows, and a `config-overrides.json` stores, a complete pricing
catalog. Only the entries that differ from the bundled catalog the file was built from
count as yours; that catalog is the one named by the file's own `version` field, so
leave `version` as you found it. Everything you did not touch keeps following the
bundled catalogs, including the next price refresh. In practice:

- Change one price and one price is customized. The section header and the banner at
  the top of the app show the count.
- Your entries win over every bundled catalog, whichever one an estimate is priced on.
- Removing an entry from the JSON does not delete the price; it goes back to the
  bundled value. To retire a price, set its `value` to 0.
- An entry under an id the bundled catalogs do not have is kept as an addition.
- If `version` names a catalog the app does not bundle (your own house catalog, say),
  there is nothing to compare against, so every entry in the file is taken as written.
- “Revert to bundled default” under Prices drops all of them; a
  `config-overrides.json` exported from Settings re-imports to the same prices.

Which bundled catalog an estimate is priced on, and how to move it to a newer one, is
covered in [update-prices.md](update-prices.md#what-happens-to-saved-estimates).

### Common edits

- **Add an environment type**: append to the Environment plan array — give it an `id`,
  `label`, methodology `description`, `componentPriceIds` (must exist in Prices), and
  `defaultStorageGB`. Then either add a scheduling rule for it or add an instance in the
  Environments panel and paint its months manually. Optional flags: `prodGrowthApplies`
  (annual growth accrues here) and `mirrorsProdByDefault` (instances mirror Production's
  storage after go-live unless unticked — UAT ships with this on; per instance the
  estimate can override it with `mirrorProdStorage`).
- **Change when DEV environments run**: edit the `dev-during-build` rule's `from`/`to`
  (it ships as Implement start → Implement end, i.e. design & development only)
  anchors. Anchors are either `{ "phaseKind": "implement", "edge": "start", "offsetMonths": 0 }`
  or `{ "event": "goLive" | "projectStart" | "horizonEnd", "offsetMonths": -2 }`.
  `offsetMonths` can also reference an estimate setting instead of a fixed number —
  `{ "setting": "prodLeadMonths", "negate": true }` is how the default `prod-lead` rule
  ties PROD's start to the "PROD lead time" input.
- **Cost a performance or extra sandbox environment**: set its storage demand in the
  Environments panel. Sandbox add-ons are no longer sold by tier; an environment is
  created from storage capacity, so its storage is its cost. Use the old tier as a
  sizing shorthand (a Tier 4 or 5 is a production-sized database). The two fee entries
  `env.addonTier2` and `env.perfTier` ship as 0: set a `value` in Prices only for an
  older Lifecycle Services agreement that still bills a sandbox slot. That entry becomes
  your customization and survives price refreshes.
- **Adjust Commerce sizing**: the e-Commerce tier/band transaction matrices, AOV band
  boundaries, and Scale Unit sizes live in **Commerce tiers & bands**; the dollar values
  they reference stay in **Prices** (`commerce.*` entries). If Microsoft changes the
  "Number of monthly transactions per SKU" table, edit the matrices here.
- **ISVs / Fabric / anything monthly, one estimate**: use custom cost items in the Inputs section (Other cost items panel) — those
  live in the estimate, not the config, so they travel with the saved estimate JSON.
- **Rows your organization proposes on every deal** (an ISV you always include, your own
  IP): add them under **Starter cost items**. Every *new* estimate starts with them,
  after the built-in tooling rows; the estimate on screen and saved estimates are never
  changed, so start a new estimate after importing. Example:

  ```json
  [
    {
      "id": "isv-forms",
      "name": "Document forms ISV",
      "category": "isv",
      "monthlyAmount": 500,
      "from": "goLive",
      "to": "horizon",
      "notes": "Placeholder. Priced per environment and per designer; confirm with the vendor."
    }
  ]
  ```

  `from`/`to` take a month number or an anchor: `projectStart` (month 1), `goLive` (the
  first go-live), `horizon` (the last month); they default to `projectStart` and
  `horizon`. An `id` that matches a built-in row (`ado-basic`, `ado-agents`,
  `ado-artifacts`, `ado-test-plans`, `azure-integration`, `example-fabric`) replaces
  that row, so you can ship your own Fabric sizing. Once copied into an estimate the
  rows are ordinary cost items: editing the starter list later does not change them.
  Share the list as a `config-overrides.json` that holds only `starterItems`; importing
  it replaces the importer's other customized sections, so send it to people on the
  bundled defaults or merge it into your team's full file first.

## 2. In the repo (rebuild)

Edit `src/catalog/*.json` and run `npm run build`. The single-file `estimator.html` then
ships your defaults to everyone who downloads it. Schemas in `src/model/schemas.ts` are
enforced by `npm run validate:catalog` and the test suite.

Prices are the exception to "edit": `src/catalog/` holds one `pricing.v<YYYY-MM>.json`
per published catalog and saved estimates are priced on the one they name, so never
change or delete a published one. Add a new file with a higher version instead
([update-prices.md](update-prices.md)).

## Scheduling rule semantics

Every rule is evaluated once per rollout; an environment is active in the union of the
resulting windows, so:

- Per-rollout environments (MIG, TRAIN) naturally re-fire for each rollout.
- Long-lived environments (PROD from first go-live − lead time, Hotfix from first
  go-live, the lead DEV box) stay on because their window extends to the horizon.
- A rule whose phase anchor doesn't exist in a rollout is skipped for that rollout.
- `count: { "input": "concurrentDevs" }` spawns one instance per developer (DEV01…).
- `appliesTo: "firstInstance"` limits a rule's window to the first instance of a
  multi-instance type — how the default `dev-lead-forever` rule keeps only DEV01
  running past go-live for ISV upgrades, installs, and troubleshooting.
- `scope: "firstRollout"` evaluates a rule once, against the rollout with the earliest
  go-live, instead of once per rollout — how the default `gold-through-golive` rule ends
  GOLD two months after the *first* go-live regardless of how many waves follow. A
  `goLive` anchor inside such a rule means the first go-live.

Grid overrides are sparse deltas on top of the rules: re-running rules (changing a phase,
adding a rollout) never destroys your manual cell edits, and every overridden cell is
flagged in the UI and the Excel export.
