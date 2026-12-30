# New app setup 24: The new app was not registered in our own tooling

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The Finance profile had a null deploy section, so `deploy-train.mjs plan finance` printed an empty chain (later fixed in profiles/finance.json). The stray check printed "unknown project 'finance'" and Finance has no board in board.mjs. Added by the Playbook lane; not in the original list.

## WHY (the first wrong assumption)
First wrong assumption: a new repo is picked up by tooling automatically.

## Rule
Register the app at setup time: profile with a deploy section that passes `deploy-train.mjs doctor`, board status recorded, stray check knows the project.

## Gate
G04. Check: registration block in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- profiles/finance.json (backup pre-deploychain-20261230).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
