# New app setup 25: Parallel lanes edited the same files

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Two lanes both edited `src/main.tsx` and `CLAUDE.md`. After PR 19 merged, lane A3 had to merge main (conflicts only in those two files). It merged rather than rebased because force-push is a hard stop. Added by the Playbook lane.

## WHY (the first wrong assumption)
First wrong assumption: independent lanes do not collide. Shared entry files always collide.

## Rule
Parallel lanes own disjoint files; the shared ones are named in the brief up front and ordered.

## Gate
G25 (checklist item). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Lane A3 hand-back.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
