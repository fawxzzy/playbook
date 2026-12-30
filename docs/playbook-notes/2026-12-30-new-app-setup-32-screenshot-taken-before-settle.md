# New app setup 32: A capture photographed the boot splash mid-fade

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
standalone-proof capture 4b was taken straight after `goto` with no settle, so the picture showed the boot splash mid-fade. The check passed; the wrong picture was found only by reading the PNG.

## WHY (the first wrong assumption)
First wrong assumption: a passing check means the capture shows the intended state. A check and a picture can disagree when the screen is still animating.

## Rule
A capture waits for the screen to settle (the target element visible and animations done) before the shot, and every PNG is read by a person or the reviewer before the proof is accepted.

## Gate
G32 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance standalone-proof capture 4b, reported by the coordinator; found by reading the PNG.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
