# Emulation harness standard

Standing rule (2026-12-28): every app we build must be fully emulatable by an agent on any device, so the agent can test alone and a person can test easily.

An app meets the standard when it ships five things, declared in one JSON manifest:

1. **Test mode** that is switched on explicitly, is provably off for real users, and never grants anything real (purchases, rewards, data).
2. **State jump**: a way to open any screen or state directly, with an index of the screens and states that can be jumped to.
3. **Mock server**: a local stand-in for the backend that never writes live data.
4. **Device matrix**: named devices covering every device class below.
5. **Playthrough**: one script that drives the app end to end on that matrix, saves screenshots and checks layout shift and console errors.

## Device categories (all required)

| Category | Meaning |
| --- | --- |
| `iphone-small` | Small iPhone viewport (for example iPhone SE) |
| `iphone-large` | Large iPhone viewport (for example Pro Max) |
| `ipad` | Tablet viewport |
| `android` | Android phone viewport |
| `desktop` | Desktop browser viewport |
| `safari-webkit` | The WebKit engine (Safari behaviour), not only Chromium |
| `standalone` | Installed / home-screen display mode (safe areas, no browser chrome) |

Extra categories are allowed; none of the seven may be missing.

## Manifest

Path is the repo's choice (the example uses `docs/emulation-harness.json`); the verify rule is told where it is. Start from [`templates/emulation-harness.example.json`](templates/emulation-harness.example.json).

| Field | Rule |
| --- | --- |
| `testMode.enableWith` | Non-empty text: how test mode is switched on |
| `testMode.productionGuard` | Repo path of the file or test proving test mode is off for real users; must exist |
| `testMode.grantsRealEffects` | Must be `false` |
| `stateJump.entry` | Non-empty text: how to jump to a screen or state |
| `stateJump.index` | Repo path of the file listing jumpable screens or states; must exist |
| `mockServer.path` | Repo path of the mock server; must exist |
| `mockServer.writesLive` | Must be `false` |
| `devices` | List of `{ "name", "category" }` covering all seven categories |
| `playthrough.script` | Repo path of the playthrough script; must exist |
| `playthrough.saves` | Must include `screenshots` |
| `playthrough.checks` | Must include `layout-shift` and `console-errors` |

All paths are repo-relative and stay inside the repo.

## Enforcement

The opt-in verify rule `requireEmulationHarness` reads the manifest and fails with one stable-coded failure per problem; see [Verify rules](REFERENCE/verify-rules.md#requireemulationharness). Enable it per repo in `playbook.config.json`:

```json
{
  "verify": {
    "rules": {
      "requireEmulationHarness": [{ "manifest": "docs/emulation-harness.json" }]
    }
  }
}
```

The rule proves the harness is declared and its files are present. It does not run the playthrough: running it (and reading the screenshots) stays the job of the app's own CI or the agent that builds the app. Nothing in this standard has been verified on a real phone; the harness exists to make emulated checks routine, not to replace a real-device check.
