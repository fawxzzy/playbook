# New app setup 08: A test regex passed while pinning nothing

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Web PR 284's parity test used `/finance.*mazerName|mazerName.*finance/`, which matched unrelated text and would have passed with the behaviour removed. Fixed in 3db48f6 by asserting on the real gate functions (showMazerNameRow, mazerNameIsSoleUsername) in tests/finance-account-parity.test.mjs.

## WHY (the first wrong assumption)
First wrong assumption: a green test pins the behaviour. A source-text regex can pass without it.

## Rule
Every new test must fail when its fix is reverted; the author or reviewer records that revert check. Prefer calling the real function over matching source text.

## Gate
G21. Check: tests.newTests in `new-app-proof.mjs` (each entry needs a recorded revert failure). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Web PR 284, fix 3db48f6.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
