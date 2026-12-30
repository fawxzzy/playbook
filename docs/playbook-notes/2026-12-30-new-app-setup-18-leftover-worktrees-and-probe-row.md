# New app setup 18: Leftover worktrees and a probe row blocked cleanup and rollback

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
20 finance-* worktrees were left behind. One analytics probe row (app=finance) was written live, so the analytics rollback SQL refuses until that single row is deleted.

## WHY (the first wrong assumption)
First wrong assumption: probes are free. A live probe write changes what the rollback has to handle.

## Rule
Retire merged worktrees; delete or record every probe row, and say which rollbacks it blocks.

## Gate
G08. Check: cleanup block in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Go-live closeout; analytics events_app_check migration.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
