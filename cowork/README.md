# Copilot Cowork skill: d365-cost-estimate

A Microsoft 365 Copilot Cowork skill that interviews a seller through the D365 F&SCM
discovery questions and produces a `.estimate.json` file importable into this repo's
estimator (`estimator.html` → **Open JSON**). Skills use the
[Agent Skills open standard](https://learn.microsoft.com/microsoft-365/copilot/cowork/cowork-plugin-development)
— the same `SKILL.md` format as Claude Code, so the skill also works there
(copy `skills/d365-cost-estimate` into any `.claude/skills/`).

## Layout

```
cowork/
├── README.md                       this file
├── build-skill-zip.ps1             builds dist/*.zip (public + one per overlay)
├── skills/d365-cost-estimate/      the public skill
│   ├── SKILL.md                    the interview + generation workflow
│   └── references/
│       ├── estimate-schema.md      the JSON contract + validation checklist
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
can't read this repo). When any of these change, update the matching reference and
re-share:

| App source | Mirrors into |
| --- | --- |
| `src/model/schemas.ts` (estimateSchema) | `references/estimate-schema.md`, both `.estimate.json` files |
| `src/model/estimate.ts` (`newEstimate()`) | `references/template.estimate.json` |
| `src/catalog/licenses.json` (license ids) | `references/question-mapping.md`, `references/estimate-schema.md` |
| `src/catalog/commerce.json` (tier/band/CSU ids) | `references/question-mapping.md`, `references/estimate-schema.md` |
| `src/catalog/environments.json` (env type ids) | `references/estimate-schema.md` |
| `src/model/estimate.ts` (`seededItems()`) | `references/estimate-schema.md`, `references/template.estimate.json` |
| `estimator.html` (any rebuild) | re-run `build-skill-zip.ps1` |

Sanity check after schema changes: `npm test` runs `tests/cowork-refs.test.ts`, which
parses both reference JSON files (and any overlay's `references/*.estimate.json`) through
the real import path.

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
