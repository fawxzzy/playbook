# New app setup 21: iOS masking and a small source: black corners and upscaling

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
A 627 px source had art about 13 px from the tile edge, against iOS masking and the maskable safe zone (art inside a radius of 0.40 x width). Upscaling the small source is not acceptable.

## WHY (the first wrong assumption)
First wrong assumption: one icon file fits every surface. iOS applies its own mask and the maskable safe zone is stricter than the tile.

## Rule
apple-touch is opaque and full-bleed with no black corners, maskable art stays inside the safe zone, and a small source is never upscaled (ask for a larger source instead).

## Gate
G17. Check: icons.masking in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance icon v2 lane (F2) measurements.

## Status
Fix in flight; the coordinator updates this status after the fixed build is deployed and the check below passes on the live alias.
