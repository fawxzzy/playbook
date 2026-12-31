# Harness leak gate: the test harness never reaches players, and a new player lands on Home

Standing rule (2026-12-30, owner): the test harness can never reach players, and a new player must land on Home. Lesson: `docs/playbook-notes/2026-12-30-test-harness-reached-players-new-player-landed-on-test-level.md`.

## Why

Live Mazer was seen opening into a test level instead of Home. The only CI guard (Mazer `assert-prod-bundle-clean.mjs`) greps the built files for 7 fixed marker strings and never launches the build, so it cannot see a harness route that ships by design (`?previewLevel=N`, QA query switches), a stale storage flag, a hook with a new name, or what a first launch actually shows. The cause of the sighting is not established; the lesson note ranks the candidates and says which are unconfirmed.

## What it is

One gate, driven by a per-app config, with two checks. The installed side is the source of truth (`~/.claude/scripts/harness-leak-gate.mjs`, skill `harness-leak-gate`); this repo vendors it as `integrations/claude-harness-leak-gate/` with `MANIFEST.json` (sha256 and size per file), checked by `scripts/harness-leak-gate-parity.mjs`.

```
node ~/.claude/scripts/harness-leak-gate.mjs --config <app>/harness-leak-gate.json [--dist <dir>] [--only static|launch] [--shots <dir>] [--json]
```

Exit 0 OK, 2 FAIL, 1 bad input (config, dist, flags), 3 UNKNOWN (a check could not run, never a pass). FAIL beats UNKNOWN. One line per finding: `OK|FAIL|UNKNOWN|ALLOWED|WAIVED static|launch <subject>: <detail>`, then a summary line.

| Check | What it does |
| --- | --- |
| STATIC | Scans every text file in the built dist and the sourcemap `sources`: configured markers (`query-param`, `storage-key`, `window-hook`, `module`, `literal`), any window hook shaped `__X_(TEST\|QA\|HARNESS\|MOCK\|DEBUG\|E2E\|FIXTURE)__` (generic, no config), and harness module paths that were not tree-shaken (`forbiddenPaths`). A marker meant to ship needs `allowedInProd: true` and a written `why`, and prints `ALLOWED`. An empty dist is UNKNOWN. |
| FIRST LAUNCH | Serves the dist on 127.0.0.1 and opens it in WebKit iPhone emulation with every non-local request blocked. Case 1, fresh storage: the first screen must be Home, must not be a declared test screen, and the final URL must not contain a `forbiddenUrl` string. Then one case per `query-param` marker (`?<param>=1`) and per `storage-key` marker (set in localStorage and sessionStorage), plus explicit `poisons`, each in a fresh context: each must still land on Home. A page that never answers a script check is UNKNOWN. |

An app whose real first screen is not Home (a demo maze, a tutorial) declares it in `alsoAccept` with a written `reason`; the line says "not Home itself". The gate checks the screen the config declares; the owner decides which screen is right. `poison: false` waives one poison run and also needs a written `why` (prints `WAIVED`).

## Adopting it (describe, then wire in the app's own lane)

1. Write `harness-leak-gate.json` (schema `harness-leak-gate.config.v1`) next to the app's release config. List every way into a harness, test level or QA state: grep the source for `URLSearchParams`, storage keys that switch screens, `window.__`, `import.meta.env.DEV` branches, `previewLevel`-style routes, scenario registries.
2. App CI, after the production build: run the gate with `--only static` anywhere; the launch check needs Playwright WebKit (Playbook does not install it).
3. Release (`project-release`): run both checks on the exact unaliased build before any alias move; FAIL blocks the move. Not run is not verified.
4. A red line is a failing test: fix the build, not the config. Any `allowedInProd`, `poison: false` or `alsoAccept` entry is a decision and carries the owner's exact words.

Relations: `emulation-harness` requires a test mode that is "OFF for real users"; this gate is the proof on the built output. `new-app-setup` G13 proves the app boots; this gate proves what it boots into. It is a new proof, not a new G-number; that call is the coordinator's. This change adds the package only: no app runs the gate in CI yet.

## Proof it fires

Install-side test `scripts/tests/harness-leak-gate.test.mjs` (16 tests, needs Playwright WebKit): fixture `clean` is green; `leaky` is red in both checks; `poisoned` is green statically and red only in the launch check (the key is built at run time, so only the poisoned run sees it); `newplayer-test-level` is red on the first launch (a new player lands on a test level). Repo CI runs `test/scripts/harness-leak-gate-parity.test.mjs`, which replays the static check on the vendored fixtures (red on `leaky`, green on `clean`, blind-by-design on `poisoned`) with no browser.

## Parity

```
node scripts/harness-leak-gate-parity.mjs                      # vendored copy vs MANIFEST.json (CI)
node scripts/harness-leak-gate-parity.mjs --installed          # ~/.claude vs MANIFEST.json
node scripts/harness-leak-gate-parity.mjs --write --from       # copy the installed files in, rewrite the manifest
```

## What it cannot prove

- Emulation only (Playwright WebKit, not Safari on iOS). A real first launch on a phone stays a phone check.
- It finds only entry points the config names, the generic window-hook names and module paths. A harness path nobody listed and no marker reveals is not found; a storage key built at run time is caught only if the config lists it.
- It does not choose Home for an app and does not run any app's build; adoption per app is that app's lane.
- `scripts/lib/pw.mjs` (the shared Playwright loader) is installed-side and not vendored here.
