# New app setup 29: Boot test timed out at 5 s under suite load

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
The Finance boot test timed out at the 5 s test limit when the whole suite ran. Cause: the boot path used a dynamic import of `./mount` plus `App`, which cost 4-5 s to load under suite load. Fixed with a static import (Finance commit e481c03).

## WHY (the first wrong assumption)
First wrong assumption: a boot test that passes alone has headroom. Under full-suite load a dynamic import of the whole app is the slow step.

## Rule
Boot-path code imports the mount and App statically; a boot test is run inside the full suite, not only alone, and must finish well under its limit.

## Gate
G29 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance standalone-launch lane (Finance PR 22), commit e481c03, reported by the coordinator; not re-run by this lane.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
