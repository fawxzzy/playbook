# New app setup 36: sharp returned striped alpha and black edge pixels

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
In the Web icon lane, a sharp blur of 1-channel raw data returned 3 channels, which gave a striped alpha; the fix is `toColourspace('b-w')` plus a channel-count assertion. Premultiplied rounding then left black pixels at alpha 1-11, fixed with a defringe radius of 9.

## WHY (the first wrong assumption)
First wrong assumption: image operations keep the channel count and colour of the input. Raw buffers lose that metadata and premultiplied edges hide dark fringe pixels.

## Rule
Raw image pipelines assert channel count after every step, convert to the intended colourspace explicitly, and defringe premultiplied edges. The icon rules in lessons 19 to 23 (pinned source, measured claims, masking, surface table, colour from the icon) still apply.

## Gate
G36 (checklist item recorded by hand in bundle.checklist). Pointer: icon gates G15 to G19. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Web icon lane (W-3, W-4), reported by the coordinator; the Web icon PR was not merged when this was written.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
