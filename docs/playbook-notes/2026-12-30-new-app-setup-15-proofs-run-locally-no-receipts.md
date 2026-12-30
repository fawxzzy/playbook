# New app setup 15: Proofs ran locally and left no receipt

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
signin-proof, install-proof and touch-audit are not part of Finance CI; they run locally. `signin-proof.mjs --no-build --out X` failed with ENOENT. Tests sw-offline.test.ts and test-mode-bundle.test.ts timed out at 60 s under load.

## WHY (the first wrong assumption)
First wrong assumption: a proof that ran once on one machine is evidence. Without a receipt file nobody can check it later.

## Rule
Each browser proof writes a receipt file; the receipts (standalone-launch, install, offline, sign-in) are part of the proof bundle. Local-only proofs are named as such.

## Gate
G14. Check: receipts in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance repo scripts signin-proof.mjs, install-proof.mjs, touch-audit; the timeouts were seen under load and are INFERRED to be load related.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
