# CLAUDE.md

D365 F&SCM cloud cost estimator. Single-file deliverable: `estimator.html` (committed
build artifact — rebuild with `npm run build` after any src change and re-commit it).
Pure data catalogs in `src/catalog/`; pure engine in `src/engine/`; React UI in `src/ui/`.

## HARD REQUIREMENT: estimate JSON backward compatibility

**Every `.estimate.json` a user has ever exported must open in every future version of
the tool.** Saved estimates are the durable format (users keep them for years; the
Cowork skill in `cowork/` generates them; a browser autosave that fails the schema is
set aside with a banner offering it as a download, but it no longer opens — a breaking
change still strands users' work).

Any change to `estimateSchema` (`src/model/schemas.ts`) must be one of:

1. **Additive** — new fields are `.optional()` or `.default(...)` so files written
   before the field existed still parse (precedent: `disabledEnvIds`, schemas.ts:182).
2. **Versioned with migration** — bump `schemaVersion` AND extend
   `parseEstimateJson`/`loadSavedEstimate` (`src/model/persistence.ts`) with a
   migration chain so every historical version still parses and upgrades. Never make
   `schemaVersion` reject an older number.

Never: rename/remove a field, tighten a type, or narrow an enum in a way that rejects
previously valid files.

**Enforcement:** `tests/compat.test.ts` parses frozen era fixtures from
`tests/compat/fixtures/` through the real import path. Fixtures are **append-only** —
never edit or delete one to make the suite pass; if a fixture fails, the schema change
is wrong. When the shape gains a field, freeze an additional feature-complete fixture
for the new era.

## Other invariants

- Prices live only in `src/catalog/pricing.v<YYYY-MM>.json`, one file per published
  catalog, with per-entry `sourceUrl`/`guideSection`/`asOf` (`asOf` is always the date
  the price was checked; an announced future price carries `effectiveFrom`). Every
  catalog is bundled (`src/model/catalogs.ts` globs them; the highest version is the
  latest). Published catalogs are **append-only**: a refresh adds a file, and never
  edits or deletes an older one, because an estimate is priced on the catalog named by
  its `meta.catalogVersion` and the compat fixtures and `samples/` are computed on
  their pinned catalog. Refresh procedure: `docs/update-prices.md` (needs the D365,
  Power Platform, AND Copilot Studio licensing guide PDFs).
- `samples/` holds example estimates that `tests/samples.test.ts` checks against
  figures derived by hand (`tests/samples.expected.json`). If a sample's total moves,
  find out why; do not re-snapshot the expected figures to make the suite pass.
- Golden parity fixtures (`tests/golden/fixtures/local/`) come from a private client
  workbook — gitignored, never commit; the suite skips when absent.
- `cowork/` is the M365 Copilot Cowork skill that generates estimate JSONs from
  discovery answers. Its `references/` mirror `schemas.ts` and the catalogs. The JSON
  Schema, the valid-id lists and `meta.catalogVersion` in the reference estimates are
  generated: run `npm run gen:cowork` whenever the schema or a catalog changes
  (`tests/cowork-refs.test.ts` fails when they are stale). The prose is still by hand.
  Then rebuild `cowork/dist/` via `cowork/build-skill-zip.ps1`. See `cowork/README.md`
  for the sync table.
- The public skill is vendor-neutral. Organization-specific content (company or product
  names, house IP, extra questions) lives **only** in gitignored `cowork/overlays/<id>/`
  and is layered in at build time via `<!-- overlay:<anchor> -->` markers in `SKILL.md`.
  Never add such content to a tracked file; never remove or rename an anchor without
  noting it in the commit message (overlays break loudly on a missing anchor). Format and
  workflow: `cowork/README.md` → "Customize for your organization"; tutorial:
  `docs/extending.md`.
- Public repo: before publishing, scan for employer or client names, internal
  paths, and partner pricing (cost/margin/discount columns). Match case-sensitively
  and check whole words — a short acronym otherwise hits inside ordinary
  identifiers and buries the real result. `tests/forbidden-terms.test.ts` automates
  this wherever an overlay's `forbidden-terms.txt` exists (it skips elsewhere), and
  `build-skill-zip.ps1` refuses to produce a public zip that contains one of those terms.

## Distribution channels: every estimator change must consider all three

The estimator reaches users three ways, and the last two carry the **same** skill folder
(`cowork/skills/d365-cost-estimate/`):

| Channel | What ships | How users get a change |
| --- | --- | --- |
| `estimator.html` | the app | `npm run build` + commit |
| Copilot Cowork skill | `cowork/dist/*.zip` from `cowork/build-skill-zip.ps1` (skill + estimator.html, plus overlays) | **by hand**: rebuild, delete the old skill in Cowork, upload, Re-share |
| Claude Code plugin | `.claude-plugin/` with the repo root as the plugin root (skill + root `estimator.html`) | only when `version` in `.claude-plugin/plugin.json` changes |

When you change anything in `src/`, before you call the work done:

1. Does the change alter what a seller is asked or how an answer maps to the JSON? If so,
   update the skill (`npm run gen:cowork` for the generated parts, the sync table in
   `cowork/README.md` for the prose).
2. Did the skill folder or `estimator.html` change? Then bump `version` in
   `.claude-plugin/plugin.json` **and** `metadata.version` in `SKILL.md` to the same value
   (`tests/plugin.test.ts` checks they match). Use semver: patch for estimator-only
   rebuilds, minor for skill changes, major for a skill change that breaks old overlays
   (a removed or renamed anchor).
3. Tell the user that the Cowork zip needs rebuilding and re-uploading. Nothing automates it.

Never put the version in the marketplace entry, because `plugin.json` is the only copy.
The SKILL.md text stays valid for both hosts: Cowork finds `estimator.html` in the skill
folder, the plugin at `${CLAUDE_PLUGIN_ROOT}/estimator.html`.

The skill has two jobs: build a new estimate from discovery, and reprice an existing one
to the latest catalog (it changes only `meta.catalogVersion` and reports the price changes
from the generated `references/catalog-changes.md`). `tests/skill-reprice.test.ts` proves
that recipe matches the estimator's Reprice button on every older saved estimate. The LLM
eval in `evals/` runs the skill itself: `claude plugin eval . --allow-tools Write` (about
$0.30 a run, three runs by default; add `--no-publish` to keep the report local). A price
refresh that adds a catalog must update the catalog version the eval graders expect, and
the test fails until it does.

Three things enforce this: the PostToolUse hook in `.claude/settings.json`
(`scripts/claude-hooks/channel-reminder.mjs`), which reminds Claude after it edits
`src/` or the skill; `scripts/check-channels.mjs`, which the pre-push hook runs to refuse a
push that changes the skill or `estimator.html` without a plugin version bump; and
`tests/plugin.test.ts`. Validate the manifests with `claude plugin validate .`. One warning
is expected and fine: this file sits at the plugin root.

## Commands

- `npm test` — full suite (catalog validation, engine, compat gate, golden if present)
- `npm run build` — Vite single-file build; postbuild copies `dist/index.html` to `./estimator.html`
- `npm run verify` — type-check, tests, and a check that the committed `estimator.html`
  matches a fresh build of `src/` (the build date is the only difference allowed)
- `npm run gen:cowork` — regenerate the Cowork skill's generated references
- `npm run hooks:install`: point this clone at `scripts/hooks/` (pre-push runs `npm run verify`, then `scripts/check-channels.mjs`)
- `claude plugin validate .`: check the plugin and marketplace manifests
- `claude plugin eval . --allow-tools Write`: run the skill's LLM eval cases in `evals/` (costs tokens)
