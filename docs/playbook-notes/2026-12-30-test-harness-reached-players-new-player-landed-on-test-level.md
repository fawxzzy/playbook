# Test harness reached players: a new player landed on a test level

Source: owner report 2026-12-30 ("live Mazer was seen opening into a test level instead of Home"), then a read-only source check of Mazer `origin/main` `1c96588e` and of the Finance `origin/main` `b4268de` test-mode gate. No live Mazer URL was requested and nothing in the Mazer repo was changed.

## WHAT happened
Failure Mode: live Mazer was seen opening into a test level instead of Home. The owner's report is the only record: no ledger, handoff, memory note or board event names the URL, the browser or installed app, the build, the time or a screenshot, so the exact cause is NOT established. What the source check does establish is that nothing in CI asserts what a new player sees first, and that the app ships routes whose names say "test".

Confirmed from Mazer source (`git show origin/main:<path>`, read only):
- The DEV test harness (`src/testHarness/*`, `?testmode=<scenario>`) is dead code in a production build: `testModeBoot.ts` is guarded by `import.meta.env.DEV`, `resolveTestModeRequest` returns null unless `dev === true`, and CI runs `scripts/test-harness/assert-prod-bundle-clean.mjs`, which greps the built files for 7 fixed marker strings. No evidence this guard failed.
- `?previewLevel=N` (Level Preview, "a dev/QA hidden route, not a player feature", `src/legacy-runtime/legacyLevelPreview.ts`) is NOT behind a build flag. It ships in the production bundle; only the install gate stands in front of it in a browser tab. The same holds for the QA query switches `runtimeDiagnostics=1` (exposes `window.__MAZER_QA__`), `authFixture=authenticated`, `staircase`, `leaderboardFixture`, `helpFixture`, `boardsFixture`.
- Since 2026-12-20 (PR #902, build default ON) a first-time browser-tab visitor with empty storage who opens a bare `/` is put into Level Preview at level 5, seed 7: the address bar becomes `/?previewLevel=5&seed=7`, with no title screen (`src/boot/browserTutorialBoot.ts`, `legacyBrowserTutorialLab.ts`). `docs/ops/MAZER-INSTALL-GATE-ALWAYS-ON-2026-11-14.md` records this as the design ("not a bug", checked 2026-12-24 in Chromium and WebKit emulation, PR #918). A stored `mazer.lab.tutorial.v1` value beats the default, so a stale `1` replays the demo.
- A hand-built preview artifact on 2026-12-29 skipped two of five patches and landed on the install gate and a tutorial maze while the link was called ready (memory `feedback-app-preview-needs-receipts-and-real-chrome-look`).

Candidate causes, ranked by evidence (none is confirmed as what the owner saw):

| # | Candidate | Evidence | Strength |
|---|---|---|---|
| C1 | The browser-tab demo maze (Level Preview 5/7) shown to a first-time visitor on `/` | Code and design doc confirm it happens on an empty profile; matches "test level instead of Home" | Strongest, UNCONFIRMED that it is the sighting |
| C2 | A stale or injected switch: `mazer.lab.tutorial.v1=1` in storage, or a saved link carrying `previewLevel` or a QA param | Code confirms the switches are honoured in production; no observed case | Medium, UNCONFIRMED |
| C3 | An iOS Add to Home Screen taken while the demo URL was in the address bar | The boot code restores the visitor URL before Add to Home Screen reads it, which shows the authors saw the risk; the doc lists the real-iPhone look as still open | Weak, UNVERIFIED on a real phone |
| C4 | DEV harness code in a production bundle | A guard exists; no evidence of a miss; the guard only knows 7 fixed strings, so a renamed or new harness hook would pass | Weak |
| C5 | A non-production or hand-built copy mistaken for live | The 2026-12-29 hand-build is documented; does not match "live" | Weak |
| C6 | An older deployed build | Not checked (no live probe allowed in this lane) | UNKNOWN |

## WHY (the first wrong assumption)
First wrong assumption: "the test harness is off for players" was treated as one claim and proven only at its narrowest point, the DEV-only `testmode` bundle grep. Test entry points come in four shapes (a DEV module, a query param that ships, a storage flag that persists, a window hook), and "a new player lands on Home" was never asserted at all: the first-launch tests pin which entry paths show the demo, not that the demo is not a test level. The emulation harness rule asked for a test mode "OFF for real users" and left the proof to a bundle grep.

## Rule
The test harness can never reach players, and a new player must land on Home. A harness, QA, preview or debug entry point is either absent from the production build or proven inert in it; a first launch with empty storage lands on the app's Home; a stale test flag in storage or a harness query param must not move a player off Home. If an app's intended first screen is not Home (a demo or tutorial), the app owner declares it in the gate config with a written reason, so the choice is visible and is never the gate's.

## Gate
`harness-leak-gate` (installed `~/.claude/scripts/harness-leak-gate.mjs`, skill `harness-leak-gate`, vendored here as `integrations/claude-harness-leak-gate/`, rule page `docs/HARNESS_LEAK_GATE.md`). Exit 0 OK, 2 FAIL, 1 bad input, 3 UNKNOWN. Two checks from a per-app config:
1. STATIC scan of the built dist and sourcemap sources: configured markers (query param, storage key, window hook, module, literal), a generic `__X_(TEST|QA|HARNESS|MOCK|DEBUG|E2E|FIXTURE)__` hook detector, and harness module paths that were not tree-shaken.
2. FIRST LAUNCH from a local static server in WebKit iPhone emulation with every non-local request blocked: fresh storage must land on Home (and not on a declared test screen or a harness URL); then once per harness query param and storage key, poisoned in, the build must ignore it and still land on Home.

Proof it fires: four fixture sites in the install-side test `harness-leak-gate.test.mjs` (16 tests). `clean` is green; `leaky` is red in both checks; `poisoned` is green in the static scan and red only in the launch check (the key is built at run time); `newplayer-test-level` is red on the fresh launch itself (the incident shape). The vendored parity test also runs the static check on the vendored fixtures in CI, so a red-without and green-with proof runs without a browser. Not wired into any app's CI or release by this change: each app's own lane adopts it (skill section "Adopt it in an app").

## Decision
- Record the gate and the lesson now; do not claim a root cause for the sighting. The adoption order is the owner's: run the gate against Mazer's production build first, since C1 and C2 decide whether Mazer's own config needs `alsoAccept` for the demo maze or a change to the app.
- Open owner decision (not made here): is the browser-tab demo maze the intended first screen for a new player? If yes, Mazer's config declares it with the owner's exact words; if no, the first screen changes in a Mazer lane. The gate prints "not Home itself" either way.
- Not a G-number yet: it sits beside `new-app-setup` G13 (boot receipt) and `project-release` step 5; the coordinator decides whether it becomes a gate row. `new-app-setup` is not edited here.
- The Mazer check `assert-prod-bundle-clean.mjs` is left as is (not touched); the gate subsumes it with a config.

## Same-class sweep

| Spot | File | Same bug? | Action |
|---|---|---|---|
| Mazer QA query switches shipped in production (`runtimeDiagnostics`, `authFixture`, `staircase`, `leaderboardFixture`, `helpFixture`, `boardsFixture`) | Mazer `src/scenes/menuRuntimeDiagnostics.ts`, `src/legacy-runtime/*Fixture*.ts` | Yes, same shape as `previewLevel` (a test route reachable by URL in production) | Follow-up for the Mazer lane: list them in the gate config, then decide per switch: remove from prod or accept in writing |
| Finance test mode allowed by a build flag | Finance `src/testmode/gate.ts`, `src/install/bypass.ts` | Yes, and wider: `VITE_TEST_MODE=1` in a production build enables `?test=1` and bypasses the install gate | Follow-up for the Finance lane: gate on `import.meta.env.DEV` only, or prove the production env never sets the flag; run this gate on the deployed build |
| Fitness | Fitness `origin/main` | A grep for `testmode`, `__*_TEST|QA__`, `previewLevel`, `authFixture` found no hits; that is not proof of absence | Run the gate with a Fitness config in its lane |
| Fixed-marker bundle grep in one app only | Mazer `scripts/test-harness/assert-prod-bundle-clean.mjs` | Yes: any harness string not in the 7-item list passes | Superseded by the gate's config-driven markers plus the generic hook detector; no other app has even this grep |
| Emulation rule says "OFF for real users" with no first-launch proof | skill `emulation-harness` | Yes | Pointer only (coordinator); this gate is the proof step |
| Preview artifacts built by hand from stale recipes | memory `feedback-app-preview-needs-receipts-and-real-chrome-look` | Related, preview not live | Covered by the preview-receipt rule, not this gate |

## Evidence
- Mazer `origin/main` `1c96588e` (read through `git show` and `git grep`, no checkout): `src/testHarness/testModeGate.ts`, `testModeBoot.ts`, `src/boot/main.ts` (first import), `src/legacy-runtime/legacyLevelPreview.ts`, `legacyBrowserTutorialLab.ts`, `src/boot/browserTutorialBoot.ts`, `scripts/test-harness/assert-prod-bundle-clean.mjs`, `docs/ops/MAZER-TEST-HARNESS.md`, `docs/ops/MAZER-INSTALL-GATE-ALWAYS-ON-2026-11-14.md` (lines 144-154); commits #902, #918.
- Finance `origin/main` `b4268de`: `src/testmode/gate.ts`, `src/install/bypass.ts`.
- Gate run on the four fixtures: clean exit 0 (11 OK lines); leaky exit 2 (7 FAIL); poisoned exit 2 (1 FAIL, launch only); newplayer-test-level exit 2 (4 FAIL). Emulation only: Playwright WebKit 26.4, iPhone 15 profile. Nothing was checked on a real phone and no live Mazer URL was requested.

## Status
Recorded 2026-12-30. The gate and skill exist and are tested on fixtures; no app runs it in CI or release yet. The sighting's cause is unestablished; the first real run against Mazer's production build is the next evidence.
