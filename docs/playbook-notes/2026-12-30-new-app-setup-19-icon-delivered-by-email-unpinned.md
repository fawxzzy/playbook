# New app setup 19: Icon v2 arrived by email and was unpinned

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The v1 Finance logo was replaced by v2 the same day. v2 arrived as an email attachment (subject "Fawxzzy Finance icon v2 (replaces earlier logo)", sha256 f8f48ea6...8ec8d92, 627x627).

## WHY (the first wrong assumption)
First wrong assumption: the mailbox is a source of record. Same lesson as 05, repeated.

## Rule
Pin the source in the repo with its sha256 at arrival; every surface derives from the pinned file.

## Gate
G15. Check: icons.source in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Session spec file finance-icon-v2-20261230 (Zac's message 2).

## Status
Fix in flight; the coordinator updates this status after the fixed build is deployed and the check below passes on the live alias.
