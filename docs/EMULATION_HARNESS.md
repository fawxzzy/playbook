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
| `playthrough.command` | Optional. The exact one-line command that runs the playthrough with its flags (for example `node scripts/test-harness/run.mjs --preset default --scenario all`). When present, receipt findings print it. Without it they print `node <script>` for a `.js`, `.mjs` or `.cjs` script, or the script path alone for any other file |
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

## Receipt: proof the playthrough ran (opt-in `requireReceipt`)

The manifest check cannot tell whether the harness ever ran. A repo can additionally require a receipt, `emulation-receipt.v1`, written by its own playthrough at the end of a run. Contract: [`packages/contracts/src/emulation-receipt.schema.json`](../packages/contracts/src/emulation-receipt.schema.json); template: [`templates/emulation-receipt.example.json`](templates/emulation-receipt.example.json).

| Field | Meaning |
| --- | --- |
| `schema` | `"emulation-receipt.v1"` |
| `appSha` | Full 40-hex commit the playthrough ran on |
| `createdAt` | ISO-8601 timestamp |
| `manifest` | Repo path of the manifest the run was driven from; must equal the rule entry's `manifest` |
| `devices[]` | `{ name, category, engine, passed }` for every device actually driven |
| `scenarios[]` | Names of the scenarios played |
| `screenshots[]` | `{ path, sha256 }`: repo-relative path and SHA-256 of each saved image |
| `cls` | `{ value, budget, passed }`: worst layout shift against the budget |
| `consoleErrors` | Console errors and unhandled rejections seen (must be 0) |
| `exitStatus` | Playthrough exit status (must be 0) |

### Writing it

Playbook adds no Playwright dependency and no CLI command. The repo's own playthrough drives the browsers, then calls the dependency-free helper [`scripts/emulation-receipt.mjs`](../scripts/emulation-receipt.mjs) (copy that one file into the repo; it uses only `node:` built-ins):

```js
import { writeEmulationReceipt } from './emulation-receipt.mjs';

const { receipt } = writeEmulationReceipt({
  repoRoot: process.cwd(),
  manifest: 'docs/emulation-harness.json',
  devices: [{ name: 'iPhone SE', category: 'iphone-small', engine: 'chromium', passed: true } /* ... */],
  scenarios: ['home', 'level-30'],
  screenshots: ['test-results/emulation/home-iphone-small.png'],
  cls: { value: 0.02, budget: 0.1 },
  consoleErrors: 0
});
process.exitCode = receipt.exitStatus;
```

The helper takes `appSha` from `git rev-parse HEAD` when you do not pass one, hashes each screenshot from disk, computes `cls.passed` and `exitStatus`, and writes `.playbook/emulation-receipt.json` (override with `outPath`). It throws, and writes nothing, when its input is untrustworthy (a screenshot that is not on disk, a device with no engine, a non-numeric CLS). Red results are not an error: they are written as a receipt with `exitStatus: 1`, so verify reports the real reason.

### Enforcing it

```json
{
  "verify": {
    "rules": {
      "requireEmulationHarness": [
        {
          "manifest": "docs/emulation-harness.json",
          "requireReceipt": true,
          "receipt": ".playbook/emulation-receipt.json",
          "uiPaths": ["src", "public"]
        }
      ]
    }
  }
}
```

`requireReceipt` defaults to `false`, so existing entries are unchanged; `receipt` and `uiPaths` are optional. Run the playthrough (the manifest's `playthrough.command`), then `playbook verify`, in the same CI job (the receipt and the screenshots it lists must be in the workspace; they are normally not committed). Failures start with one of these codes:

| Code | When |
| --- | --- |
| `receipt-missing` | No receipt file at the configured path |
| `receipt-invalid-json` / `receipt-invalid` | Not JSON / not a valid `emulation-receipt.v1` (one failure per bad field) |
| `receipt-path-invalid` | The receipt or a screenshot path leaves the repo |
| `receipt-manifest-mismatch` | The receipt came from a different manifest |
| `receipt-stale` | The receipt does not match this commit (see below) |
| `receipt-device-category-missing` | A category (the seven, plus any the manifest declares) has no device in the receipt |
| `receipt-device-failed` | A listed device did not pass |
| `receipt-device-engine-mismatch` | No passed `safari-webkit` device ran on the `webkit` engine |
| `receipt-cls-over-budget` | `cls.value` is over `cls.budget`, or `cls.passed` is false |
| `receipt-console-errors` | `consoleErrors` is above 0 |
| `receipt-exit-status` | `exitStatus` is not 0 |
| `receipt-screenshot-missing` / `receipt-screenshot-hash-mismatch` | A listed screenshot is gone, or its SHA-256 differs |

**What a finding tells you to run.** Every receipt code whose remedy is "run the playthrough again" (`receipt-missing`, `receipt-invalid-json`, `receipt-manifest-mismatch`, `receipt-stale`, `receipt-device-category-missing`, `receipt-device-failed`, `receipt-device-engine-mismatch`, `receipt-cls-over-budget`, `receipt-console-errors`, `receipt-exit-status`, `receipt-screenshot-missing`, `receipt-screenshot-hash-mismatch`) ends its Fix on the command from the manifest, with the order to use it: run it in the same checkout, after your last commit under `uiPaths` and before `verify`; a later commit under those paths makes the receipt stale again. The receipt is per workspace and normally not committed, so a new checkout or worktree starts without one and its first `verify` reports `receipt-missing` until you run the command. Source order: `playthrough.command` (non-empty), else `playthrough.script`; the command is printed only when it is one line, has no control characters and is at most 300 characters, otherwise the finding keeps its generic text and adds "See playthrough in <manifest>". With neither field the generic text stays. Playbook only prints the command; it never runs it. The two category and engine codes usually mean a run limited to some devices or scenarios, so run the full manifest command. Codes whose remedy is something else (`receipt-path-invalid`, `receipt-invalid`) keep their text.

**Freshness check (deterministic, git only).** The receipt is current when `appSha` equals `HEAD`. Otherwise it is current only if `appSha` is an ancestor of `HEAD` and no file matched by `uiPaths` (default: the whole repo) changed between `appSha` and `HEAD`, ignoring the receipt file and the screenshots it lists. That lets a committed receipt pass, since a commit cannot name its own sha, and lets docs-only commits keep a receipt valid when `uiPaths` is scoped. If `appSha` is not in the checkout (rewritten history, or a shallow clone that is too short), the receipt is stale: use `fetch-depth: 0` or enough depth in CI. Uncommitted edits in the working tree are not inspected; CI runs on a clean checkout.

Without `requireReceipt` the rule proves the harness is declared and its files are present. It never runs the playthrough: running it (and reading the screenshots) stays the job of the app's own CI or the agent that builds the app, and the receipt above is how verify learns it happened. A green receipt is emulated-browser evidence only. Nothing in this standard has been verified on a real phone; the harness exists to make emulated checks routine, not to replace a real-device check.
