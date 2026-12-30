# New app setup 28: A message Zac typed mid-turn was invisible to the quote index

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (28 lessons, gates G01 to G28).

## WHAT happened
A message Zac typed mid-turn from the phone connector (transcript row type attachment, attachment.type queued_command, origin.kind human) was not indexed by the zac-words tool: find returned nothing and cite for that row was refused, so the icon-v2 spec was saved without a receipt. The indexer was fixed on 2026-12-30 (rowsOf now indexes human queued_command rows; peer and task-notification rows stay excluded; a survey of 827 queued_command rows over 63 transcripts found 652 task-notification, 166 peer and 9 human) with a replay test, and both Finance specs are now sealed.

## WHY (the first wrong assumption)
First wrong assumption: every message Zac types arrives as an ordinary user row. A message typed while a turn is running arrives as a queued command row.

## Rule
Lane briefs must pass spec-brief.mjs check --require-receipt before dispatch, so a spec without a proven quote receipt is never handed to a lane.

## Gate
G28 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Coordinator note 2026-12-30; fix in scripts/zac-words-lib.cjs with test replay af499681:L1553 in scripts/tests/zac-words.test.mjs (18/18 pass, as reported by the coordinator, not re-run by this lane).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
