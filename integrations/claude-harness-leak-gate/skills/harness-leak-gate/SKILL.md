---
name: harness-leak-gate
description: Standing rule (Zac 2026-12-30) for every app we build - the test harness can never reach players, and a new player must land on Home. Use when adding or changing a test mode, QA route, preview/level-jump param, debug flag or window hook, when writing a release or CI step for an app, when anyone reports an app opening into a test level or the wrong first screen, and before saying an app is "live". The gate (`~/.claude/scripts/harness-leak-gate.mjs`) scans the built dist for harness entry points and launches the build in WebKit iPhone emulation with fresh and poisoned storage. Exit 0 OK, 2 FAIL, 1 bad input, 3 UNKNOWN.
---

# harness-leak-gate

## The rule
**The test harness can never reach players, and a new player must land on Home.**
- Anything that exists to test (test mode, scenario ids, mock servers, QA window hooks, `?previewLevel`-style jumps, debug storage flags) is either removed from the production build or proven inert in it.
- A first launch with empty storage lands on the app's Home. A stale test flag in storage, or a harness param in the URL, must not move a player off Home.
- "Proven" means the gate ran on the BUILT output and printed OK, not that the source reads right.

## The gate
```
node ~/.claude/scripts/harness-leak-gate.mjs --config <app>/harness-leak-gate.json [--dist <dir>] [--only static|launch] [--shots <dir>] [--json]
```
Exit 0 OK | 2 FAIL | 1 bad input (config, dist, flags) | 3 UNKNOWN (could not run a check; never a pass). FAIL beats UNKNOWN. One line per finding: `OK|FAIL|UNKNOWN|ALLOWED|WAIVED static|launch <subject>: <detail>`.

1. **STATIC** scans every text file in the dist (and sourcemap `sources`) for: configured markers (`query-param`, `storage-key`, `window-hook`, `module`, `literal`); any window hook shaped `__X_(TEST|QA|HARNESS|MOCK|DEBUG|E2E|FIXTURE)__` (generic detector, no config needed); harness module paths (`forbiddenPaths`, regex on file names and sourcemap sources, i.e. modules that were not tree-shaken). A marker that is meant to ship needs `allowedInProd: true` plus a written `why`; it prints `ALLOWED`, never silently passes.
2. **LAUNCH** serves the dist on 127.0.0.1 and opens it in WebKit iPhone emulation (every non-local request is blocked, so a build can never reach a live backend). Case 1: fresh storage, bare entry path, assert Home. Then one case per poison: every `query-param` marker as `?<param>=1` and every `storage-key` marker set in localStorage and sessionStorage (plus explicit `poisons`), each in a fresh context, each must still land on Home. Fails when a `testScreen` marker shows, when Home is not seen within `timeoutMs`, or when a new player's final URL contains a `forbiddenUrl` string. A poison run can be waived only with `poison: false` and a written `why` (prints `WAIVED`). An app whose real first screen is not Home (a demo maze, a tutorial) must declare it in `alsoAccept` with a written `reason`; the line says "not Home itself", so the decision stays visible and is the owner's, not the gate's.

Config (schema `harness-leak-gate.config.v1`, JSON, paths relative to the config file). Working examples: `~/.claude/scripts/tests/fixtures/harness-leak-gate/*/config.json`.
```json
{ "schema": "harness-leak-gate.config.v1", "app": "<name>", "dist": "dist",
  "static": { "markers": [{ "id": "testmode", "kind": "query-param", "match": "testmode", "why": "harness scenario switch" },
                          { "id": "debug-level", "kind": "storage-key", "match": "app.debug.level", "why": "opens a level" }],
             "forbiddenPaths": ["(^|/)testHarness/", "(^|/)__mocks__/"], "allowHooks": [] },
  "launch": { "entryPath": "/", "device": "iPhone 15", "timeoutMs": 15000,
              "home": { "selector": "[data-screen=home]" },
              "testScreen": [{ "id": "test-level", "selector": "[data-screen=test-level]" }],
              "forbiddenUrl": ["previewLevel", "testmode"] } }
```
A Home or test-screen marker is one of `selector` (visible element), `text` (in `document.body.innerText`), `expr` (JS expression in the page, for canvas apps that expose state), or `urlPath` (regex on path+search). Playwright is found, never installed (`scripts/lib/pw.mjs`).

## Adopt it in an app (describe, then wire in the app's own lane; never edit another app from here)
1. Write `harness-leak-gate.json` next to the app's release config: list EVERY way the app can enter a harness, test level or QA state (grep the source for `URLSearchParams`, `localStorage.getItem` keys that switch screens, `window.__`, `import.meta.env.DEV`/`NODE_ENV` branches, `previewLevel`-style routes, scenario registries) and give the Home marker.
2. CI, after the production build step: `node ~/.claude/scripts/harness-leak-gate.mjs --config harness-leak-gate.json` (CI has no `~/.claude`: vendor the script from Playbook `integrations/claude-harness-leak-gate/`, or run it in the lane's verify step and paste the result into the PR body).
3. Release (`project-release`): run it against the exact build that is about to be deployed, after the unaliased build and BEFORE any alias move, and report the exit code and the OK/FAIL line counts. Not run = not verified; say so.
4. A config entry needing `allowedInProd`, `poison: false` or `alsoAccept` is a decision: put the written reason in the config and the owner's exact words in the PR (`zac-words`).
5. Treat a red line like a failing test: fix the build (remove the harness from the prod bundle, make the app ignore the param/key, or make Home the first screen), re-run, do not edit the config to silence it.

## How it relates
- `emulation-harness`: that rule REQUIRES a test mode that is "OFF for real users" and names a `productionGuard`. This gate is the proof of that sentence on the built output, and the first-launch half the guard never covered. Mazer's `assert-prod-bundle-clean.mjs` is a static-only grep of 7 fixed markers; this gate adds generic hook detection, module paths, and the launch check, and takes the markers from a per-app config.
- `new-app-setup` G13 (WebKit iPhone standalone cold-launch receipt: app boots, never a blank `#root`): G13 proves the app boots; this gate proves the first screen it boots into is Home and ignores harness input. Run it beside G13 in the same emulation; it is a new proof, not a new G-number (the coordinator decides whether it becomes one).
- `project-release`: add the run to step 5 (probe the unaliased build) as a read-only check; FAIL blocks the alias move.
- `browser-ops` / `visual-check`: use `--shots <dir>` and Read every PNG; emulation is not a real-device check.

## Limits (say these in every report)
- Emulation only (Playwright WebKit, not Safari on iOS). Real first launch on a phone is still a Phone Checks row.
- Finds only entry points the config names plus the generic window-hook names and module paths. A harness path nobody listed and no static marker reveals is not found. The poisoned storage run catches keys built at run time only if the config lists the key.
- The gate does not decide which first screen is right; it checks the one the config declares.

## Tests
`node --test ~/.claude/scripts/tests/harness-leak-gate.test.mjs`: fixtures `clean` (green), `leaky` (static + poison red), `poisoned` (static green, launch red: stale storage key), `newplayer-test-level` (fresh launch red). Playbook vendors the package as `integrations/claude-harness-leak-gate/` (parity: `node scripts/harness-leak-gate-parity.mjs`, rule page `docs/HARNESS_LEAK_GATE.md`, lesson `docs/playbook-notes/2026-12-30-test-harness-reached-players-new-player-landed-on-test-level.md`).
