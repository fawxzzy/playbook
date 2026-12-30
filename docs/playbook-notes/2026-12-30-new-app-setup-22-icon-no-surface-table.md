# New app setup 22: No single list of icon surfaces

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
No single generate-from-one-source pipeline or surface list covered the Finance app assets, Web storefront-icon.webp, the email icon, the OAuth/account icon and the fawxzzy.com card. Some surfaces were never checked live.

## WHY (the first wrong assumption)
First wrong assumption: the surfaces are obvious. They are spread across two repos and the mail and OAuth providers.

## Rule
Keep ONE surface table (path, size, sha256 for every surface) generated from the one pinned source, with a live hash-match per row.

## Gate
G18. Check: icons.surfaces in `new-app-proof.mjs` (required kinds: manifest, apple-touch; plus portal-card, email, oauth for apps with accounts). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance F2 lane and Web W1 lane surface tables.

## Status
Fix in flight; the coordinator updates this status after the fixed build is deployed and the check below passes on the live alias.
