# New app setup 17: Account-portal wiring was missed on day one

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Listing Finance on the account portal and wiring the app registry came after go-live: Web PR 280 shipped the card without account claims, held draft PR 281 was replaced by draft PR 284 (head 3db48f6, 10/10 CI), merge only after one live Finance sign-in.

## WHY (the first wrong assumption)
First wrong assumption: an app is its own repo. A new app also lives in the shared portal and registry.

## Rule
Put the portal listing and app registry wiring on the day-1 list, before the first go-live.

## Gate
G02. Check: portal and appRegistry in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Web PRs 280 to 284.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
