# New app setup 12: Briefs lacked the verbatim spec block

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Reviewer and lane-worker briefs for the Finance work did not contain a literal `## Spec (verbatim)` block. The spec-brief check only warns until 2027-01-05.

## WHY (the first wrong assumption)
First wrong assumption: a paraphrase of the request carries the same requirements. Workers then build to the paraphrase.

## Rule
Every brief carries Zac's exact words in a `## Spec (verbatim)` block (`spec-brief.mjs`).

## Gate
G23 (checklist item). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Spec-brief warn recorded in the Finance go-live closeout.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
