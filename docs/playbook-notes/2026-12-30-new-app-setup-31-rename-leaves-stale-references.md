# New app setup 31: A file rename left stale references behind

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
After a file rename in Finance, stale `src/boot/start.tsx` references stayed in `bootstrap.tsx` and `BootRecovery.tsx`, and a spacing typo remained in `boot.ts`. All were fixed in Finance commit 2f45d0b.

## WHY (the first wrong assumption)
First wrong assumption: the compiler or tests will find every reference to the old name. Comments, strings and dynamic references survive a rename.

## Rule
After any rename or move, grep the repo for the old path and the old name, fix every hit, then run typecheck and lint before the push.

## Gate
G31 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance PR 22, commit 2f45d0b, reported by the coordinator; not re-run by this lane.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
