# Design rounds: the options differed only in colour and a moved card

Source: Zac, 2026-12-30 (Web PR #285 feedback and the design-round request). Shared skill and gate: `design-round` (see `docs/DESIGN_ROUND.md`).

## WHAT happened
Failure Mode: design rounds (website, Mazer, Finance, Roblox) came back with options that looked "the same but slight diff", twice. The Web PR #285 round was the second: Zac's words were "A, B and C only rearranged the same cards on the page, they weren't new designs". The options differed in colours, type, copy or the order of the same cards; the layout, the menus, the HUD and the screen structure were the same in every option, so picking between them was not a real choice. The lint that existed (`options-page-lint` check `options-differ`) passes any pair whose rendered pixels differ, and a recolour always differs in pixels.

## WHY (the first wrong assumption)
First wrong assumption: "different pixels" means "different design". A pixel diff measures paint; Zac judges structure (where things sit, how you navigate, what status shows, how many screens). Nothing in the round process said an option has to change structure, so a worker meeting "make 3 options" took the cheapest variation. Second gap: a round had no single comparison link and no record of which branches belonged to it, so nothing stopped an option merging before Zac chose.

## Rule
Each option in a design round varies layout, menus, HUD and screen structure, not just colours: between any two options at least one structural axis differs, normally two or more. Colour, type, opacity, copy and a nudged block do not count. One comparison link per round. Website looks lab round 1 (three truly different directions) is the quality bar. Nothing merges, and nothing deploys, before Zac's pick; after the pick only the picked option merges. A round that is genuinely only about colour says so in Zac's own words (`structureExempt`, 30+ characters) and gets a WARN, never a silent pass.

## Gate
Installed-side gate (the repo vendors it as `integrations/claude-design-round/`):
- `structure-signature.mjs` reads each rendered option without looking at colour: layout (a coarse box grid), screen structure (tree shape), menus (nav bars, tab bars, drawers, rails and where they sit), HUD (pinned status chips) and, for canvas-only games, an edge map of the picture. A pair with no differing axis is the SAME.
- `options-page-lint.mjs --url` rule `structure-differ` and `design-round-lint.mjs check <design-round.json>` FAIL a round that has such a pair; an unreachable or blank option is UNVERIFIED, never a pass. `check` writes a receipt; `pick` records Zac's words.
- `hooks/picks-publish-gate.cjs`: the comparison page (`<meta name="design-round" content="<id>">`) cannot be published without a PASSING receipt. Kill switch `DESIGN_ROUND_GATE=off|warn`, log `state/picks-gate.jsonl`.
- `hooks/design-round-merge-guard.cjs`: `gh pr merge` and `git merge` of any option's PR or branch is denied until the pick is recorded, and then only the picked option merges. Kill switch `DESIGN_ROUND_MERGE_GUARD=off|warn`, log `state/design-round-guard.jsonl`.
- Repo side: `scripts/design-round-parity.mjs` keeps the vendored copy byte-identical to its MANIFEST (CI runs `test/scripts/design-round-parity.test.mjs`).

Not enforced: the quality bar itself and "look at every option" (skill prose and the round brief template); `gh api .../merge`, the GitHub web button and auto-merge are not seen by the merge guard.

## Decision
Judge structure from the DOM boxes and the picture's edges, not from colour: a colour-blind signature with five axes and per-axis thresholds, instead of asking a model whether two screenshots "look different". Deterministic, runs headless, names the axis that failed. The round is one manifest (`design-round.json`) so the link, the options and their PRs/branches are one record the publish gate and the merge guard both read.

## Evidence
- Red without / green with: `design-round-structure.test.mjs` (13 tests; a 3-option round that differs only in colour, font, opacity and copy FAILS, a round with a bottom tab bar, a left rail and a hamburger drawer PASSES, and the pixel lint `options-differ` PASSES the colour-only round that `structure-differ` fails); `design-round-lint.test.mjs` (7 tests: colour-only round fails and every option's merge is blocked, layout round passes, pick unlocks only the picked option); `picks-publish-gate.test.mjs` (12 tests, 5 new: no receipt / failed receipt denied, passing receipt allowed, exempt rules, kill switches and log).
- Existing tests still green after the change: `options-page-lint.test.mjs` and the 7 earlier picks-publish-gate tests.

## Status
Recorded 2026-12-30. Gate live on the installed side; the repo carries the vendored copy, the parity check and `docs/DESIGN_ROUND.md`. Not yet proven on a real Mazer, Finance or Roblox round.
