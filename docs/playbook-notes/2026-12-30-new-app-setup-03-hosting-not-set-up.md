# New app setup 03: Hosting was not set up when the app was first called ready

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The Vercel project had been created from the CLI with the preset Other (output `public`), so a `vercel.json` was needed. `docs/DEPLOY.md` still said "Still to confirm" for Vercel production env values and the OAuth redirect list. DB schema/migration, the analytics app check and the edge functions were applied later.

## WHY (the first wrong assumption)
First wrong assumption: hosting is a final step that can be read off the repo. Every hosting item is outside the repo and has to be read back live.

## Rule
Every hosting item gets a live readback before anything is announced: project and framework preset, `vercel.json`, domain, env names, auth redirect allow-list, DB schema and migration, edge-function redeploys, analytics app check.

## Gate
G01. Check: hosting.items in `new-app-proof.mjs`; each needs a live readback or it is UNKNOWN. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance docs/DEPLOY.md at go-live (worktree finance-standalone-20261230).
- Schema and migration, analytics events_app_check and edge functions (analytics v11, send-email v12, reset v4) were applied during the go-live session; exact hashes are in that session's closeout.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
