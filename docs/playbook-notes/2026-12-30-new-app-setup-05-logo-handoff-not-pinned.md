# New app setup 05: The logo handoff had no pinned source and no reviewed pipeline

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The Finance logo arrived as an email attachment. The source PNG lived outside git (a temp folder, sha c9b6d39a...8219, 1254x1254). The repo pin only arrived with logo-assets PR 16, the Web swap (PR 282) came after go-live, and the email and OAuth icon were never verified.

## WHY (the first wrong assumption)
First wrong assumption: the asset handed over in chat or mail is the source of record. It is not reproducible until it is in the repo with a hash.

## Rule
Pin the delivered source in the repo with its sha256 the moment it arrives, and keep one surface table of everything derived from it (see lessons 19 and 22).

## Gate
G15 and G18. Check: icons.source and icons.surfaces in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance logo-assets PR 16; Web PR 282 reviewer P3s: the render script did not pin the icon-512/192 input hashes, and wording was stale at docs/runbooks/auth-email-hook.md:28.
- Email and OAuth icon verification: UNVERIFIED at the time.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
