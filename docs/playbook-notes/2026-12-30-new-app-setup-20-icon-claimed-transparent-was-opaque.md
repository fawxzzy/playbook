# New app setup 20: The icon was described as transparent outside but is opaque

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The v2 file was described as having a transparent outside; the dispatcher's measurement says alpha is 255 everywhere with pure black outside the rounded tile. REPORTED by the dispatcher, not re-measured by this lane.

## WHY (the first wrong assumption)
First wrong assumption: a description of an asset is a measurement of it.

## Rule
Measure every claimed property of a delivered asset (alpha, size, corners) before use, and record claimed against measured.

## Gate
G16. Check: icons.claimed equals icons.measured in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Dispatcher findings list for the icon lane (INFERRED as reliable, UNVERIFIED by this lane).

## Status
Fix in flight; the coordinator updates this status after the fixed build is deployed and the check below passes on the live alias.
