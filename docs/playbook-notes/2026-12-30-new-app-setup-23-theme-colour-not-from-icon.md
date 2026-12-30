# New app setup 23: Theme colour was not derived from the icon

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The portal accent was rgb(52,211,153) while the brand mint was #80f8c8, and the brand is now lime, so accents differed between app, portal and email. Listed as a follow-up in the go-live closeout.

## WHY (the first wrong assumption)
First wrong assumption: an accent chosen once stays right. It must be derived from the logo whenever the logo changes.

## Rule
Theme accents derive from the pinned icon source (hash recorded) and are the same on every surface.

## Gate
G19. Check: theme in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Go-live closeout follow-up list.

## Status
Fix in flight; the coordinator updates this status after the fixed build is deployed and the check below passes on the live alias.
