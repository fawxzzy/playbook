# New app setup 34: A foreground wait was moved to the background anyway

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
A foreground `pr-watch` was moved to the background by the harness after 180 s although the brief required foreground waits only. This lane saw the same behaviour: a 9-minute poll loop was moved to the background after 180 s, and chained short sleeps are blocked by a hook.

## WHY (the first wrong assumption)
First wrong assumption: a brief can force a wait to stay in the foreground. The tool backgrounds any command running longer than about 180 s.

## Rule
Briefs do not demand foreground waits longer than 170 s. Long waits are background tasks that report on completion, or polls that each end under 170 s; do not chain sleeps.

## Gate
G34 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance standalone-launch lane (F1-8) and this Playbook-recording lane, 2026-12-30.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
