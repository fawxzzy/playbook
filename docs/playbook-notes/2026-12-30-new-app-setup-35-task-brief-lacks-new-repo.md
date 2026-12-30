# New app setup 35: task-brief.cjs had no entry for the new repo

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
`task-brief.cjs` supports only the repos mazer, fitness and web, so for repo finance the failure-history step had nothing to read. Related to lesson 24 (the profile, board and stray check), which did not list this helper.

## WHY (the first wrong assumption)
First wrong assumption: registering the profile covers every per-repo helper. Some helpers keep their own table of repos.

## Rule
At setup, grep the tools for the existing repo names (mazer, fitness) and add the new app to every per-repo table, including `task-brief.cjs`.

## Gate
G35 (checklist item recorded by hand in bundle.checklist). Extends G04. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance standalone-launch lane (F1-9), reported by the coordinator.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
