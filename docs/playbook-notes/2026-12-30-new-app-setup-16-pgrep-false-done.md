# New app setup 16: A pgrep wait loop reported done while work was still running

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
A pgrep-based Monitor wait signalled a finished run when it was not (memory feedback-monitor-no-pgrep-git-bash, first seen 2026-12-03; seen again in the Finance session).

## WHY (the first wrong assumption)
First wrong assumption: pgrep works in Git Bash. It does not exist there, so an until-loop on it exits immediately.

## Rule
Wait on a marker file or `gh run watch --exit-status`, never on pgrep in Git Bash.

## Gate
G24 (checklist item). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Memory feedback-monitor-no-pgrep-git-bash.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
