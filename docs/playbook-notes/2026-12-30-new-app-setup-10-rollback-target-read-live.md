# New app setup 10: The rollback line must be read live, not remembered

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The rollback for the Finance alias was seen as `vercel alias set <previous deployment> finance.fawxzzy.com --scope fawxzzy`. The rule that it must be read from the live alias just before the move already exists in the project-release skill.

## WHY (the first wrong assumption)
First wrong assumption: the previous deployment is whatever the last log said. It may have changed.

## Rule
Read the rollback target from `vercel alias ls` or `vercel inspect <alias>` immediately before the alias move and write the line into the report. Owner of the rule: skill project-release; this file is a pointer, not a second copy.

## Gate
G06. Check: rollback block in `new-app-proof.mjs` (source must be alias-ls or inspect). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- project-release skill (rollback and deploy chain).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
