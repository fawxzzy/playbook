# New app setup 27: A stale local checkout was read as main

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (28 lessons, gates G01 to G28).

## WHAT happened
A read-only sweep subagent reported that Mazer main has no signedOutHandoffBoot.ts. The local checkout C:/ATLAS/repos/mazer was at HEAD 1670c8af while origin/main was 659e6e96; commit ace88677 (MAZER-ACCT-040: signed-out launch goes straight to the account host) had added src/boot/signedOutHandoffBoot.ts and src/legacy-runtime/legacySignedOutHandoff.ts. The wrong finding about the shared flow went into lane briefs until it was re-read with git show origin/main:<path>.

## WHY (the first wrong assumption)
First wrong assumption: the local checkout of a repo is main. It is only as new as its last fetch and checkout.

## Rule
Any claim that the shared flow, a file or a behaviour does or does not exist on main is read from origin/main after git fetch (git show origin/main:<path>) and cites the sha it was read at.

## Gate
G27 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Coordinator note 2026-12-30: local HEAD 1670c8af versus origin/main 659e6e96; commit ace88677.
- Corrected by re-reading with git -C <repo> show origin/main:<path>.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
