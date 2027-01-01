# New app setup 44: the brand-kit check existed but no gate ran it, so a new app could be called live with kit values hard-coded

Source: Zac, 2026-12-30 ("One brand kit: one shared set of tokens, fonts, fox icon files (black/grey, neon lime) and themes that every app pulls from"), Playbook PR 166 (merged `f7c3575b`) and follow-up F1 of the five lessons, 2026-12-31. Part of the new-app-setup set (44 lessons, gates G01 to G44; lessons 29 to 44 were added after the first 28).

## WHAT happened
PR 166 added the read-only check `~/.claude/scripts/brand-kit-check.mjs <app-dir> --kit <app-kit dir> [--json]` (exit 0 OK, 2 FAIL, 1 bad input), the skill `brand-kit` and `docs/BRAND_KIT.md`. It left the gate text as a proposal: the lesson `2026-12-30-one-brand-kit-shared-tokens-fonts-icons-themes.md` says "Proposed G44" and `docs/BRAND_KIT.md` says wiring it into `new-app-proof.mjs` is a later step. Until that step, nothing in the proof ladder asked for the check, so an app could reach rung 2 ("live, emulated") with a kit colour typed into its source, its own `@font-face` for a kit family, or a byte copy of a kit icon. The Finance read-back on 2026-12-30 (`b4268de` against kit `99dbb71`) was exactly that: exit 2, with the kit canvas and on-accent written out in `src/install/config.ts` and `src/styles/brand.css`.

A second gap showed while wiring it. The gate count is written by hand in several places: the `new-app-setup` skill (description and "N stable gates" text), the `playbook-gates` skill, and the header of each newest lesson. Every new gate means editing all of them, and nothing compared them with the gate list in `new-app-proof.mjs`, so one missed edit would go unnoticed.

## WHY (the first wrong assumption)
First wrong assumption: "a check script plus a skill is enough, the gate can be wired later". A check nobody is required to run is not a gate: the ladder reads only what is in the proof bundle, so an absent record has to read UNKNOWN and refuse "live". Second: "the counts in the docs will be updated with the gate". Hand-written counts drift unless a test compares them.

## Rule
G44 is a live-tier gate beside G41. The proof bundle carries the output of `brand-kit-check.mjs <app-dir> --kit <app-kit dir> --json` as `brand-kit`, taken on the deployed sha. No record is UNKNOWN (live refused). A record with exit other than 0, `ok` false, a non-zero `fail` count or any FAIL finding is FAIL. WARN findings (a kit colour in html or the manifest, an app re-declaring a kit `--fx-*` token) do not fail the gate. A record that proves nothing is UNKNOWN: a kit that owns no colours, fonts or icons, zero scanned files, or a folder name that is not the app's. Apps already live (Mazer, Fitness, FawxzzyWeb) are reported, not blocked: there is no retrofit lane.

## Gate
G44 (live tier, evaluated in `~/.claude/scripts/new-app-proof.mjs`, rule text in the skill `new-app-setup`). FAIL when the app hard-codes a kit colour or kit font family, declares `@font-face` for a kit family, holds a byte copy of a kit font or icon file, or does not import `@fawxzzy/app-kit/theme/tokens.css` (the check's own rules; this gate reads its result, it does not re-scan). Exit 1 (bad input, for example a wrong `--kit` path) is FAIL, never a pass. Defers to G41 for the copy scan of shell and components, to G15-G19 and G37 for the icon pin and the one measured brand file, and to the `brand-kit` skill for the open brand decisions (D1 accent default, D2 fonts, D3 fox icon files, D4 themes, D5 Roblox), which stay with the owner.

## Decision
- The gate reads a recorded result; it does not run the check. The check stays a separate read-only tool so the bundle is a record and the gate is deterministic.
- Live tier, not advisory: a hard-coded kit value is the same class of defect as a copied component (lesson 41), and an absent record must not pass as "live".
- Counts cannot go stale: the installed test `new-app-proof.test.mjs` compares `new-app-proof.mjs gates --json` with the "N stable gates G01-Gnn" text in the `new-app-setup` skill, the `G01-Gnn` range in the `playbook-gates` skill, one line per gate in the skill, and the header of the newest lesson (this file).

## Evidence
- Installed tests: new G44 cases (no record UNKNOWN, red record FAIL, exit 1 FAIL, ok false with exit 0 FAIL, hidden FAIL finding FAIL, wrong schema FAIL, empty kit UNKNOWN, zero files UNKNOWN, other app folder UNKNOWN, WARN-only OK, template UNKNOWN), a CLI case that pastes real `brand-kit-check.mjs --json` output (green then red) into a bundle, and the count-sync test. The new tests were run against the old script first and failed (3 failing), then passed after the gate was added.
- `node ~/.claude/scripts/catalog.mjs check`: 0 errors after the skill description was kept under its 1000 character limit.

## Status
Recorded 2026-12-31. Docs only in this repository: the gate lives in the installed `new-app-setup` skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule. Not verified here: a real Finance bundle with a `brand-kit` record (Finance has not been re-run since the kit moved), and the check's `app` field is the folder name, so a record taken from a folder not named for the app reads UNKNOWN until it is re-run from a folder named for the app.
