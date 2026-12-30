# New app setup 41: the new app did not reuse the other apps' patterns

Source: Finance app audit, 2026-12-30. Part of the new-app-setup set (41 lessons, gates G01 to G41; lessons 29 to 41 were added after the first 28).

## WHAT happened
Failure Mode: Finance did not reuse the other apps' patterns (the drop-down main menu and others). It depends on `@fawxzzy/app-kit` at `v0.1.0` and mounts the kit shell, theme, install controller and account client, but the rest of what Fitness and Mazer already had was hand-ported into Finance instead of moved into shared code: the install screen decision, gate policy, copy, config and context (`src/install/{resolveScreenKind,gatePolicy,copy,config,context}.ts`), the install CSS (`src/styles/install.css`) and the sign-in glue (`src/account/{signedOutLaunch,returnNotice}.ts`). Each says in a comment that it is a port of Fitness or Mazer code, and a parity test pins the Finance copy to the Fitness original. Its main nav is a bottom dock with its own tab markup on the kit `fx-dock` class, not the drop-down main menu Mazer uses; no shared main-nav code exists in any app or in the kit.

## WHY (the first wrong assumption)
First wrong assumption: "variant reuse" is satisfied by copying the reference app's file and changing the config. A copy is a second implementation: it drifts, needs its own parity test, and the next app copies it a third time. The setup gates checked that the install and sign-in behaviour existed, not where the code came from.

## Rule
A new app is not built until it uses the shared shell and components. Shared code, not copies: when the kit lacks a piece, the piece moves into `@fawxzzy/app-kit` first (tagged, with a consumer smoke test) and the app imports it at a pinned tag. A hand-port, a file commented as a port of another app's, or a parity test that pins two copies together does not count.

## Gate
G41 (live tier: an app cannot reach rung 2 "live (emulated)" while G41 is not OK). Check: `new-app-proof.mjs reuse <app-dir> --ref <other app dirs> --kit <app-kit dir>`, pasted into the proof bundle as `reuse`. It fails when the kit is not a pinned-tag dependency or `package-lock.json` does not resolve it to a sha (no lockfile is a warning), when a required kit module (shell, theme, install, auth for apps with accounts, main nav) has no value import (the main nav also passes on markup using the kit `fx-dock` class), when a source comment marks a file as a port or copy of another app, or when a code file over 250 bytes is byte-identical (line endings normalised) to one in a reference app or the kit. Vendored tooling such as `playbook-runtime.mjs` and a UI file sharing a name with a reference app's file are warnings only. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

Sibling check: Playbook `core-reuse-check` catches a duplicate core inside one repo; G41 catches copies across apps.

## Decision
The standard is `docs/standards/APP-BLUEPRINT.md` in `fawxzzy/atlas` (added by ATLAS PR #255): per area, the pattern to keep, the reference implementation, the kit module today or target, and what a new app must take, plus the ranked list of what moves into the kit next. The main nav is an open owner decision there (header drop-down as in Mazer, or bottom tab bar as in Fitness since 2026-11-26 and Finance); until it is decided a new app takes its main nav from the kit in either form and never builds its own.

## Evidence
- G41 on Finance origin/main `b4268de`, with Fitness, Mazer and FawxzzyWeb `origin/main` snapshots as references: kit pinned `v0.1.0` (lock `0361bbb7`), all five mounts OK, 8 FAIL findings (the 8 hand-ported files above), 3 warnings (`AppShell.tsx` and `Sheet.tsx` share a name with Fitness files; vendored `playbook-runtime.mjs`). Exit 2.
- Gate tests: `new-app-reuse.test.mjs` (copying fixture fails, passing fixture passes, CLI exit codes) and the G41 cases in `new-app-proof.test.mjs`.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
