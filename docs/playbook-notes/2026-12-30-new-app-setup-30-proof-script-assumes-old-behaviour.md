# New app setup 30: A proof script assumed the old behaviour and broke when the fix landed

Source: Finance go-live and follow-up lanes, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (39 lessons, gates G01 to G39; lessons 29 to 39 were added after the first 28).

## WHAT happened
signin-proof assumed a signed-out launch stays in the app. After the standalone-launch fix a signed-out launch hands off to sign-in by itself, so the proof broke; it was fixed by seeding an explicit-sign-out record (Finance fe56720). That new record then matched the proof's `/auth/i` storage filter although it holds no token, so the check `sign-out clears the stored session` failed (Finance d100316).

## WHY (the first wrong assumption)
First wrong assumption: a proof script only needs a change when the proof itself changes. A behaviour fix changes the preconditions of every proof that drives that path, and a broad storage filter matches new keys that are not session tokens.

## Rule
After any behaviour change re-run every proof script that drives the changed path in the same lane. Storage filters in proofs match token-bearing keys only, and a proof fails for the named reason, not by accident.

## Gate
G30 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance PR 22, commits fe56720 and d100316, reported by the coordinator; not re-run by this lane.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
