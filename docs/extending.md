# Extending the estimator for your organization

The D365 cost estimator ships in two parts: the single-file web app (`estimator.html`) and
a Microsoft 365 Copilot Cowork skill (`cowork/`) that interviews a seller and produces an
estimate file the app can open. Both are vendor-neutral on purpose. This guide shows how
to add **your** company's content — your name, your IP products and prices, extra discovery
questions — while still pulling every upstream improvement with a plain `git pull`.

The mechanism is an **overlay**: a private folder that the build script layers on top of
the public skill. Nothing you put there is ever committed, and the build refuses to
produce a public artifact that contains your private terms.

Worked example below: a fictional partner called **Acme** that sells an analytics add-on
named **Acme Insight**.

---

## 0. Before you start

```powershell
git clone https://github.com/dodiggitydag/d365-cost-estimator.git
cd d365-cost-estimator
npm install
npm test            # everything green?
npm run build       # produces estimator.html
```

You need Node 22.22+ or 24.15+, PowerShell 5.1 or 7, and a Microsoft 365 Copilot license with Cowork
enabled. A tenant admin is **not** required for anything in this guide.

## 1. Build the public skill once

```powershell
.\cowork\build-skill-zip.ps1 -Public
```

You get `cowork\dist\d365-cost-estimate.zip` and, next to it, `cowork\dist\stage\d365-cost-estimate\`
— the exact folder that was zipped. Open `stage\d365-cost-estimate\SKILL.md`. This is the
file Cowork reads; everything you do next modifies a *copy* of it at build time.

Notice there are no `<!-- overlay:... -->` comments in the staged copy. Now open the
source, `cowork\skills\d365-cost-estimate\SKILL.md`, and search for `overlay:`. Five
anchors:

| Anchor | Location |
| --- | --- |
| `intro` | after the "What This Skill Does" paragraph |
| `questions` | after discovery question 17 |
| `mapping` | end of the Step 2 bullets |
| `rules` | end of the Rules list |
| `resources` | end of Additional Resources |

Those are the insertion points. The build strips any anchor you don't use.

## 2. Create the overlay folder

```powershell
mkdir cowork\overlays\acme\SKILL.md.d
mkdir cowork\overlays\acme\references
```

`cowork\overlays\` is in `.gitignore`. Check: `git status` shows nothing. It never will.

## 3. Put your name on it

`cowork\overlays\acme\overlay.json`:

```json
{
  "description": "Interviews an Acme seller through D365 F&SCM discovery questions and produces a\n.estimate.json file for Acme's D365 cloud cost estimator (estimator.html, \"Open JSON\").\nEstimates the Microsoft cloud run-rate plus Acme Insight. Use when a seller asks to\n\"create a D365 estimate\", \"estimate cloud costs for a D365 deal\", or shares discovery notes.",
  "metadata": { "author": "Your Name, Acme" }
}
```

Any of `name`, `description`, `metadata.author`, `metadata.version` may be set; omit the
rest. The description matters more than it looks: Cowork picks skills by matching the
user's request against it, so keep the trigger phrases.

Leave `name` alone unless you must. Cowork identifies a skill by name, and everyone you
share with sees it.

## 4. Add a discovery question

`cowork\overlays\acme\SKILL.md.d\questions.md`:

```markdown
18. Is **Acme Insight** in scope? (Which modules, how many users, is Fabric capacity
    included in the subscription or billed separately?) See `references/acme-ip.md`.
```

The file name is the anchor. The public list ends at 17, so start at 18. Markdown only —
no frontmatter, no heading unless you want one in the skill.

## 5. Teach it how to price your product

Three small files.

`cowork\overlays\acme\references\acme-ip.md` — the catalog the skill reads:

```markdown
# Acme IP catalog

| Product | Row id | Monthly (USD) | Starts | Notes |
|---|---|---|---|---|
| Acme Insight | `ip-acme-insight` | 2,500 | first go-live | includes F2 Fabric capacity |
```

`cowork\overlays\acme\SKILL.md.d\mapping.md` — how the answer becomes JSON:

```markdown
- **Acme IP** → one `customItems` row per product, `category: "custom"`,
  `id: "ip-acme-<product>"`, `name: "Acme – <product>"`, monthly amount from
  `references/acme-ip.md`. Unknown price → `monthlyAmount: 0` + `notes: "pricing TBD"`.
```

`cowork\overlays\acme\SKILL.md.d\resources.md` — so the skill knows the file exists:

```markdown
- **`references/acme-ip.md`** — Acme IP catalog with row ids and monthly prices
```

Anything under `references/` (or any other path) is copied into the skill as-is. A file
with the same relative path as a public file **replaces** it — useful for swapping
`example.estimate.json` for one of your own, dangerous for anything else because you stop
receiving upstream fixes to that file.

## 6. Protect the public repo

`cowork\overlays\acme\forbidden-terms.txt`:

```
# case-insensitive, whole word
Acme
Acme Insight
acmecorp
```

From now on two things fail if any of these words appears in a tracked file or in the
staged public skill: `.\cowork\build-skill-zip.ps1` (public build) and `npm test`
(`tests/forbidden-terms.test.ts`). Try it:

```powershell
Add-Content cowork\skills\d365-cost-estimate\references\question-mapping.md "Acme rocks"
.\cowork\build-skill-zip.ps1 -Public      # fails, names the file and line
git checkout cowork\skills\d365-cost-estimate\references\question-mapping.md
```

The term list itself lives in the overlay, so the public repo never contains a list of
names to leak.

## 7. Build, inspect, upload

```powershell
.\cowork\build-skill-zip.ps1
```

Output:

```
Forbidden-terms scan: clean (3 terms checked)
Built ...\dist\d365-cost-estimate.zip (0.5 MB)
Applying overlay 'acme' from ...\overlays\acme
  + references\acme-ip.md
Built ...\dist\d365-cost-estimate.acme.zip (0.5 MB)
```

Open `dist\stage\d365-cost-estimate.acme\d365-cost-estimate\SKILL.md` and read it top to
bottom once. That is exactly what Cowork will see.

In Cowork: **Customize → Skills → Add ▾ → Upload skill** → `d365-cost-estimate.acme.zip`.
Open the skill → **Share → Specific users in your organization** → add your sellers.

If a skill with that name already exists, delete it first: Cowork keeps both and names the
new one `d365-cost-estimate-1`.

Test in a **new** conversation (skills load at session start): paste some discovery notes
and ask for a D365 estimate. The skill should ask about Acme Insight by name and emit an
`ip-acme-insight` row.

## 8. Take an upstream update

```powershell
git pull
npm run build                      # if src/ changed
.\cowork\build-skill-zip.ps1
```

Two ways this can stop, both on purpose:

- **"Overlay snippet 'questions.md' has no anchor"** — upstream moved or renamed an
  anchor. `git log -p cowork/skills/d365-cost-estimate/SKILL.md` shows what changed;
  rename your snippet or drop it. Also check whether the public question count moved
  past 17 and renumber.
- **"Public build contains forbidden terms"** — one of your words reached a tracked
  file. Move that text into the overlay.

Then upload the new zip (delete the old skill first) and **Re-share** so every recipient's
copy updates.

## 9. Extending the estimator app itself

The skill only writes estimate files; the numbers come from the app. Its prices, license
types, environment plan, scheduling rules and Commerce tiers are all data, editable in the
app's **Settings** without rebuilding, and exportable as `config-overrides.json` for your
team. If your organization wants different defaults baked in, edit `src/catalog/*.json`
and `npm run build`. Details: [customize.md](customize.md).

Two guard-rails to respect when you change `src/`:

- **Estimate JSON compatibility is a hard requirement.** Every file the skill or the app
  has ever produced must keep opening. New schema fields are optional or defaulted;
  `tests/compat.test.ts` enforces it with frozen fixtures.
- If the schema or a catalog id changes, run `npm run gen:cowork` to regenerate the id
  lists and the JSON Schema in the skill's `references/`, and update the hand-written
  prose to match (the sync table in [../cowork/README.md](../cowork/README.md)).
  `npm test` fails while a generated reference is out of date, and parses the reference
  JSONs through the real importer.

## 10. Contributing back

Vendor-neutral improvements — a better question, a clearer mapping rule, a new anchor —
belong in a pull request against the public repo. Company-specific content stays in your
overlay. If you need an insertion point that doesn't exist, add an anchor
(`<!-- overlay:my-anchor -->`) in `SKILL.md` and send that; anchors cost nothing in the
public build.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Build says `estimator.html not found` | never built the app | `npm run build` |
| Build says `exceeds the 5 MB companion-file limit` | Cowork caps companion files at 5 MB | shrink the app build; don't bundle the html |
| Snippet appears but with `$1` or `$&` garbled | — | it shouldn't: snippets are inserted literally. Report it. |
| Cowork ignores the new question | Cowork loaded the old skill copy | delete the old skill, start a **new** conversation |
| `npm test` fails in `forbidden-terms.test.ts` | a private term is in a tracked file | move it to the overlay |
| Overlay's `SKILL.md` "may not replace SKILL.md wholesale" | you put a full `SKILL.md` in the overlay | use `SKILL.md.d/<anchor>.md` snippets |
