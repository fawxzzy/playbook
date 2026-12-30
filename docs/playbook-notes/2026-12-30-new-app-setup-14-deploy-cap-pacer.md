# New app setup 14: The Vercel deploy cap is shared, so deploys are batched

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The team cap of 100 deploys per 24 hours is shared by all projects. Finance PRs 19 and 20 were deployed together as one deploy.

## WHY (the first wrong assumption)
First wrong assumption: each merge can deploy. The cap is shared across projects and one deploy per batch is the rule.

## Rule
One deploy per batch; record the pacer slots in the report. Owner of the rule: skill vercel-pacer.

## Gate
G07. Check: deploys block in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- vercel-pacer skill; Finance go-live closeout.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
