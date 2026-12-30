# New app setup 04: The install screen shipped after go-live

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Finance went live without the install screen that Fitness and Mazer already have. It was added in Finance PR 20 (squash ccc23ca) after go-live.

## WHY (the first wrong assumption)
First wrong assumption: the install flow is optional polish. For a home-screen app it is part of what the user sees first.

## Rule
The install screen, built from the shared Fitness/Mazer flow with config only (see skill variant-reuse), is part of the definition of live.

## Gate
G09. Check: install block in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance PR 20, squash ccc23ca.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
