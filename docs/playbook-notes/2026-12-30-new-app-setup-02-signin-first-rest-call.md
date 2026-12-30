# New app setup 02: "Could not reach your account" after a successful sign-in

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
During the live probe on build 5d5aed7 (2026-12-29 evening ET) the first REST call after sign-in (`GET /rest/v1/settings`) returned 401 PGRST303 "JWT issued at future" on two runs, right after authorize 302, token 200 and oauth/token 200. The app showed the in-flow notice "Could not reach your account". Runs 4-6 passed.

## WHY (the first wrong assumption)
First wrong assumption: if the token exchange returns 200, the next call works. A freshly issued token can be rejected by the first REST call; the app had no retry and showed a generic string instead of the reason.

## Rule
Run the sign-in proof at least 6 times and include the FIRST REST call after sign-in; retry that call once on PGRST303; the UI shows the real reason.

## Gate
G11. Check: signIn block in `new-app-proof.mjs` (runs >= 6, first call < 400, retry once on PGRST303, real error reason). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Probe script in the Finance session scratchpad (finance-live-probe.mjs); ledger note: transient, runs 2-3 failed, runs 4-6 passed.
- Local and Supabase Date headers matched (02:56:52 GMT both), so clock skew is an INFERENCE, not measured.
- INFERRED: the same error on Zac's device. The link is not proven; his device error text was not captured.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
