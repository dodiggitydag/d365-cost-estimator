## What changed

## Distribution channels

The estimator ships as `estimator.html`, the Copilot Cowork skill zip, and the Claude Code
plugin. The last two share `cowork/skills/d365-cost-estimate/`. See "Distribution channels"
in `CLAUDE.md`.

- [ ] `npm run verify` passes (types, tests, committed `estimator.html` matches `src/`)
- [ ] Schema or catalog changed: ran `npm run gen:cowork` and checked the hand-written skill prose
- [ ] Skill or `estimator.html` changed: bumped `version` in `.claude-plugin/plugin.json` and `metadata.version` in `SKILL.md` to match
- [ ] Estimate JSON stays backward compatible (additive change, or a versioned migration)
- [ ] No organization-specific names in tracked files (they belong in `cowork/overlays/`)
