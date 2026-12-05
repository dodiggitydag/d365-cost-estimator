# Copilot Cowork skill: d365-cost-estimate

A Microsoft 365 Copilot Cowork skill that interviews a seller through the D365 F&SCM
discovery questions and produces a `.estimate.json` file importable into this repo's
estimator (`estimator.html` → **Open JSON**). Skills use the
[Agent Skills open standard](https://learn.microsoft.com/microsoft-365/copilot/cowork/cowork-plugin-development)
— the same `SKILL.md` format as Claude Code, so the skill also works there
(copy `skills/d365-cost-estimate` into any `.claude/skills/`).

This same folder is also the skill in the repo's **Claude Code plugin**
(`../.claude-plugin/`, installed with `/plugin marketplace add dodiggitydag/d365-cost-estimator`).
Any edit here ships to both, so bump `version` in `../.claude-plugin/plugin.json` and
`metadata.version` in `SKILL.md` together. See "Distribution channels" in `../CLAUDE.md`.

## Layout

```
cowork/
├── README.md                       this file
├── build-skill-zip.ps1             builds dist/*.zip (public + one per overlay)
├── skills/d365-cost-estimate/      the public skill
│   ├── SKILL.md                    the interview + generation workflow
│   └── references/
│       ├── estimate-schema.md      the JSON contract + validation checklist (id lists generated)
│       ├── estimate.schema.json    the same contract as a JSON Schema (generated)
│       ├── catalog-changes.md      older catalog → latest price differences (generated)
│       ├── question-mapping.md     discovery question → JSON field rules
│       ├── template.estimate.json  minimal valid file (mirrors newEstimate())
│       └── example.estimate.json   worked two-wave example
├── overlays/<id>/                  your organization's additions (gitignored — see below)
└── dist/                           build output (gitignored)
    ├── d365-cost-estimate.zip      public skill + estimator.html
    ├── d365-cost-estimate.<id>.zip public skill + overlay <id>
    └── stage/                      the unzipped staging copies, for inspection
```

## Build & distribute

```powershell
.\build-skill-zip.ps1            # public zip, plus one zip per overlays/<id>/
.\build-skill-zip.ps1 -Public    # public zip only
.\build-skill-zip.ps1 -Overlay acme  # just that overlay's zip
```

The script never touches `skills/d365-cost-estimate/`; it stages a copy under
`dist/stage/`, adds the current `../estimator.html` (must be under 5 MB), applies the
overlay if any, and zips. Run `npm run build` first if `src/` changed.

Then in Cowork (as the skill owner):
1. **Customize** → **Skills** tab → **Add ▾** → **Upload skill** → pick the zip.
2. Open the skill's detail page → **Share** → **Specific users in your organization**
   → the sales team.
3. After editing the skill, rebuild and upload again, then **Re-share**.

Cowork treats a re-upload of a same-named skill as a *new* skill and suffixes the name
(`d365-cost-estimate-1`), so delete the old one from **Your skills** before uploading the
replacement. Skills are stored in the owner's OneDrive under
`Documents/Cowork/skills/<name>/`.

No tenant admin needed for this route. To publish it through the M365 admin
center / App Store instead, wrap it as a plugin package with the
[Agents Toolkit CLI](https://learn.microsoft.com/microsoft-365/copilot/cowork/cowork-plugin-development):
`atk import openplugin` (requires privacy/terms URLs and a `manifest.json`).

## Keep it in sync with the app

The skill's reference files duplicate facts from the app source **by design** (Cowork
can't read this repo). The facts that are plain copies are generated; the prose around
them is written by hand.

**Generated — run `npm run gen:cowork`, never edit by hand** (`npm run gen:cowork -- --check`
only reports; `scripts/cowork-refs.ts` is the generator):

| App source | Generated into |
| --- | --- |
| `src/model/schemas.ts` (estimateSchema) | `references/estimate.schema.json` (whole file); required top-level keys, phase kinds and cost item categories in the id block of `references/estimate-schema.md` |
| `src/catalog/licenses.json` (license type ids) | id block of `references/estimate-schema.md` |
| `src/catalog/environments.json` + `rules.default.json` (env type ids, derived instance ids, standard storage) | id block of `references/estimate-schema.md` |
| `src/catalog/commerce.json` (Scale Unit tier ids) | id block of `references/estimate-schema.md` |
| `src/catalog/pricing.v*.json` (latest catalog version) | id block of `references/estimate-schema.md`; `meta.catalogVersion` in both `.estimate.json` files |
| `src/catalog/pricing.v*.json` (every bundled catalog) | `references/catalog-changes.md` (whole file): the price differences between each older catalog and the latest, which the skill reports when it reprices an old estimate |

The id block is the part of `estimate-schema.md` between `<!-- generated:ids:start -->`
and `<!-- generated:ids:end -->`. Keep both markers; everything between them is
overwritten.

**Hand-written — update the matching reference when the source changes:**

| App source | Mirrors into |
| --- | --- |
| `src/model/schemas.ts` (a field added or changed) | the prose and examples of `references/estimate-schema.md`, both `.estimate.json` files |
| `src/model/estimate.ts` (`newEstimate()`, `seededItems()`) | `references/template.estimate.json`; the tenant tooling table in `references/estimate-schema.md` |
| `src/catalog/licenses.json` (license ids) | the license table and examples in `references/question-mapping.md` |
| `src/catalog/commerce.json` (bands, tiers) | the Commerce rules in `references/question-mapping.md` |
| a price the prose quotes (Azure DevOps seats and agents, credits per pack) | `references/estimate-schema.md`, `references/question-mapping.md` |
| `estimator.html` (any rebuild) | re-run `build-skill-zip.ps1` |

`npm test` runs `tests/cowork-refs.test.ts`, which fails — naming the file and telling
you to run `npm run gen:cowork` — when a generated file is out of date. It also parses
both reference JSON files (and any overlay's `references/*.estimate.json`) through the
real import path, checks that the template still mirrors `newEstimate()`, that every
license id, environment type and Scale Unit tier the reference estimates use exists in
the catalogs, and that the license table and `counts` examples in the hand-written
references name only license ids the catalog has.

## Customize for your organization (overlays)

The public skill is deliberately vendor-neutral. Anything specific to your company — your
own IP products and prices, your name in the description, extra discovery questions — goes
in an **overlay**: a folder under `cowork/overlays/<id>/` that the build script layers on
top of the public skill. Overlays are gitignored, so you can pull updates from this repo
without merge conflicts and without your private content ever entering a public commit.
Step-by-step walkthrough: [docs/extending.md](../docs/extending.md).

### Overlay folder format

| Path in `overlays/<id>/` | Effect on the built skill |
| --- | --- |
| `overlay.json` | Frontmatter overrides. Any subset of `name`, `description`, `metadata.author`, `metadata.version`. |
| `SKILL.md.d/<anchor>.md` | Injected in place of the line `<!-- overlay:<anchor> -->` in `SKILL.md`. A snippet whose anchor no longer exists fails the build (that is your signal that upstream moved things). |
| `references/*`, any other file | Copied into the skill at the same relative path; an existing file with that path is replaced. Add new reference documents this way. |
| `forbidden-terms.txt` | One term per line (case-insensitive, whole-word). The **public** build and `npm test` fail if any appears in a tracked file or the staged public skill. Put your company and product names here. |
| `README.md` | Notes for whoever maintains the overlay. Not copied into the skill. |

An overlay cannot replace `SKILL.md` wholesale — that would fork the workflow and you would
stop receiving upstream fixes. Use snippets.

### Anchors in the public `SKILL.md`

| Anchor | Where it sits | Typical use |
| --- | --- | --- |
| `intro` | after "What This Skill Does" | say who this build is for |
| `questions` | after the last numbered discovery question (17) | extra questions, numbered from 18 |
| `mapping` | end of the Step 2 bullet list | how your extra answers map to `customItems` / `copilotAgents` |
| `rules` | end of the Rules list | house rules (naming, pricing sources) |
| `resources` | end of Additional Resources | link the reference files you added |

Anchors are HTML comments, invisible when rendered, and the build strips every unused one
from the output — the public zip carries none.

### Taking upstream updates

```powershell
git pull
npm run build                # if src/ changed
.\cowork\build-skill-zip.ps1
```

If the build stops with *"has no anchor"*, upstream renamed or removed an anchor: read the
`SKILL.md` diff and adjust your snippet. If it stops on the forbidden-terms scan, one of
your terms leaked into a tracked file — move that text into the overlay. Then upload the
new zip (delete the old skill in Cowork first) and **Re-share**.
