# New app setup 06: Helpers stopped before pushing

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Lane A3 reported local head 1ba9d46 (a merge commit of main) that was NOT pushed while GitHub still had 5cca960d. The lane had used all 3 rotations. Lane B used 3 rotations too. A finishing agent pushed head 36903db, CI went green, and the merged head was b1259c9.

## WHY (the first wrong assumption)
First wrong assumption: a helper's report means its commits are on the remote. Work that is local only is lost when the helper's rotations run out.

## Rule
Push per rotation. The coordinator checks that `git log origin/<branch> -1` equals the local head at every hand-back and puts that rule in every lane brief.

## Gate
G20. Check: workers.branches in `new-app-proof.mjs` (origin head equals local head). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Lane A3 hand-back; finishing agent a68a7387; merged b1259c9.
- Verified for A3 only. The Lane B (B3) not-pushed claim is UNVERIFIED.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
