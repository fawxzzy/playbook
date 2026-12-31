# Design rounds: options must differ in structure, nothing merges before the pick

Standing rule (Zac, 2026-12-30): "Design rounds (website, Mazer, Finance, Roblox): options have come back looking 'the same but slight diff' twice. Shared design-round skill: each option varies layout, menus, HUD and screen structure, not just colors; one comparison link; website rounds are the quality bar; nothing merged before my pick."

Lesson: `docs/playbook-notes/2026-12-30-design-round-options-differ-only-in-color.md`.

## Rules

1. Each option varies layout, menus, HUD or screen structure (normally two or more of them). Colour, type, opacity, copy and a moved card do not count. A round that is only about colour declares it in Zac's words (`structureExempt`, 30+ characters) and gets a WARN.
2. One comparison link per round (`comparisonPage` in the manifest).
3. Website rounds are the quality bar: looks lab round 1 (three truly different directions, each with its own cards, type, layout, nav and background).
4. Nothing merges, nothing deploys, before Zac's pick; afterwards only the picked option merges.

## What enforces it (installed side, `~/.claude`)

| Rule | Enforced by | Switch and log |
| --- | --- | --- |
| 1 | `scripts/design-round-lint.mjs check <design-round.json>` and rule `structure-differ` in `scripts/options-page-lint.mjs --url` (FAIL on a pair with the same structure signature; unreachable or blank option = UNVERIFIED, exit 3) | flags `--no-structure`, `--structure-only`; CONFIG `structureExempt`, `structureMinAxes` |
| 2 | `validateManifest`: `comparisonPage` must be one string; the comparison page cannot be published without a passing receipt: `hooks/picks-publish-gate.cjs` (page carries `<meta name="design-round" content="<id>">`) | `DESIGN_ROUND_GATE=off\|warn`, `PICKS_GATE=off\|warn`; log `state/picks-gate.jsonl` |
| 4 | `hooks/design-round-merge-guard.cjs` (PreToolUse Bash\|PowerShell): denies `gh pr merge` and `git merge` of any option's PR or branch until `design-round-lint.mjs pick <round> --option X --words "..."` is recorded, then only the picked option | `DESIGN_ROUND_MERGE_GUARD=off\|warn`; log `state/design-round-guard.jsonl` |
| 3, looked at | skill `design-round` and its round brief template only | not enforced |

How the check reads an option: `scripts/lib/structure-signature.mjs` ignores colour and reads five axes (layout boxes, screen structure/tree shape, menus, HUD, and an edge map of the picture for canvas-only games), each with its own threshold. A pair is SAME when no axis differs. Per-axis distances are printed so the failing pair says what to change.

Receipt: `check` writes `state/design-round-receipts.json` (round id, pass, fails, options with their PR and branch, pick). The publish gate and the merge guard both read it.

## Gaps (stated, not hidden)

- `gh api .../merge`, the GitHub web button and auto-merge set from another session are not seen by the merge guard.
- A round that is never registered with `check` has no receipt; only the `design-round` meta or file name triggers the publish gate.
- A cross-origin frame or a canvas drawn blank cannot be read: UNVERIFIED, never a pass.
- The lint proves options differ structurally, not that they are good design; the choice is Zac's.
- Not yet run on a real Mazer, Finance or Roblox round.

## Proof

Install-side tests (real Chromium and the real `~/.claude` layout): `node --test ~/.claude/scripts/tests/design-round-structure.test.mjs` (13), `design-round-lint.test.mjs` (7), `picks-publish-gate.test.mjs` (13, 6 new). The colour-only fixtures FAIL and the layout fixtures PASS; the pixel lint `options-differ` passes the same colour-only round. Repo CI runs `test/scripts/design-round-parity.test.mjs`, which also replays the vendored merge guard and publish gate (red without receipt or pick, green with).

## Where it lives

The installed side is the source of truth. `integrations/claude-design-round/` is a byte-identical copy checked against `MANIFEST.json` by `node scripts/design-round-parity.mjs` (`--installed` compares `~/.claude`; `--write --from` refreshes the copy after an installed change). `scripts/options-page-lint.mjs` and `hooks/picks-publish-gate.cjs` are existing installed files extended by this change and vendored whole. The pointer line in `skills/options-page/SKILL.md` is not vendored.
