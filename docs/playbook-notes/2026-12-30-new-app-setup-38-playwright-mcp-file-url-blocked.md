# New app setup 38: Playwright MCP blocked file:// and screenshot paths

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
In the Web icon lane the Playwright MCP refused `file://` URLs and restricted where screenshots can be written.

## WHY (the first wrong assumption)
First wrong assumption: the browser tool can open a local file and save a capture anywhere.

## Rule
Serve local pages over http (a lease-managed dev server or a static server) and write captures to the allowed folder; use `scripts/phone-shot.mjs` for emulated captures.

## Gate
G38 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Web icon lane (W-8), reported by the coordinator.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
