# New app setup 13: Edge-function source differed from main in code no reviewer saw

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
`auth-send-email/resend.mjs` differed by 12 lines from earlier merged PRs that the reviewer of the current PR never saw. Functions were redeployed from fcc44c3 with a rollback copy saved first, a review and unsigned probes (401/400/202).

## WHY (the first wrong assumption)
First wrong assumption: reviewing this PR's diff covers what the deploy ships. A deploy ships the whole source, including earlier merged changes.

## Rule
Diff the WHOLE live function source against main before and after a deploy, and save the live source as the rollback copy first.

## Gate
G03. Check: drift.before and drift.after in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Rollback copy in the 2026-12-30 go-live closeout folder (rollback/); skill atlas-supabase rule (whole-source diff).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
