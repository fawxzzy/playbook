# New app setup 37: Brand constants were duplicated and drifted

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
In the Web icon lane: the icon hash was pinned in 3 places (pins.json, apps.ts, an auth-email test) and a consistency test was added; the old mint colour stayed in 5 or more files that were typed from memory; two lanes measured different limes from the same source (#c2f059 from an earlier note versus #b3ed37 measured).

## WHY (the first wrong assumption)
First wrong assumption: a colour or hash can be copied by hand into each file. Copies drift, and a colour remembered from a note is not a measurement.

## Rule
Theme colour and icon hash come from ONE measured brand file. Every place that duplicates a constant has a consistency test against it, and after a brand change the old value is grepped out of the repo. See lesson 23 for the colour-from-icon rule.

## Gate
G37 (checklist item recorded by hand in bundle.checklist). Pointer: icon gates G15 to G19. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Web icon lane (W-5, W-6, W-7), reported by the coordinator; the Web icon PR was not merged when this was written.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
