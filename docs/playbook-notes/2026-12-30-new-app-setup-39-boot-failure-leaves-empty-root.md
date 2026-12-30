# New app setup 39: A failed boot or render crash left an empty root

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
Root cause of the blank Finance launch: iOS gives a home-screen app storage separate from Safari, so the first installed launch is always signed out. The signed-out boot opened the empty dashboard and sign-in existed only in Settings. A rejected or hung boot, or a render crash, also left `#root` empty because there was no timeout and no error boundary. The browser checks passed while no proof covered a cold standalone launch with a non-empty `#root`: the reference `scripts/standalone-proof.mjs` in fawxzzy-finance FAILS on origin/main, which proves the gap (as reported by the coordinator).

## WHY (the first wrong assumption)
First wrong assumption: if the boot works signed in, a first launch works. The first installed launch is signed out, and any boot failure shows nothing without a watchdog.

## Rule
A signed-out boot shows sign-in, not an empty dashboard. Boot has a timeout and an error boundary that render a recovery screen. A cold standalone launch (WebKit iPhone preset, display-mode standalone, `#root` non-empty, reaches the account login page and returns signed in) is required in the proof before anything is called live.

## Gate
G39 (checklist item recorded by hand in bundle.checklist). Complements G13 (lesson 01 records the process gap; this lesson records the code cause). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance standalone-launch lane (F1-5, F1-10, Finance PR 22), reported by the coordinator; not re-measured by this lane.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
