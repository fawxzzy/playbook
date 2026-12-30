# New app setup 33: Lanes in one session shared a scratchpad and a locked file

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
Several lanes in the same session shared one scratchpad. `scratchpad/verify.log` was locked by another lane, so the first verify capture failed with `file in use` and showed the other lane's output.

## WHY (the first wrong assumption)
First wrong assumption: a scratch file name is private to a lane. A session scratchpad is shared by every lane in it.

## Rule
Each lane uses per-lane file names (for example `verify-<lane>.log`) for logs, captures and temp scripts.

## Gate
G33 (checklist item recorded by hand in bundle.checklist). Related: lesson 25 (disjoint files) and 26 (absolute paths). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance standalone-launch lane, reported by the coordinator.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
