# New app setup 09: A subagent was denied the QA credential and the live sign-in stalled

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
The harness denied a subagent's in-process read of the DPAPI QA credential (classifier: undermining oversight). A Management API GET was also denied on 2026-12-29 around 22:2x ET. No Finance-specific QA account exists (the standing QA accounts are Mazer and Fitness ones on the shared Supabase project). The live sign-in was parked as a Zac step.

## WHY (the first wrong assumption)
First wrong assumption: a subagent can run the one real credentialed sign-in. The harness correctly refuses, and working around a denial is not allowed.

## Rule
Plan the one real sign-in as an explicit Zac step early, as a phone-check row; never route it to a subagent (skill auth-qa); surface a denial once and do not retry or work around it.

## Gate
G12. Check: phoneCheck row id filed, not delegated, status not off, in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Ledger i16; phone rows finance-sign-in-20261229 and finance-account-screens-20261230; skill auth-qa rule added 2026-12-30.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
