# Verify rules

## `requireNotesOnChanges`

This rule enforces that when application code paths change, `docs/PLAYBOOK_NOTES.md` must be updated in the same change.

Code paths checked by default:

- `src/**`
- `app/**`
- `server/**`
- `supabase/**`

## Example failure output

```text
✖ Verification failed
Base: origin/main

[requireNotesOnChanges] Code changes require a notes update.
Evidence: triggered files (1): src/foo.ts
Fix: Update docs/PLAYBOOK_NOTES.md with a note describing WHAT changed and WHY.
```

## `migrationsAppendOnly`

Opt-in rule that keeps applied migrations immutable. Within the configured globs a change may only **add** files; a modified, renamed or deleted file fails verification. A rename counts as removing the base path, so renaming an applied migration fails, while renaming a file into the migration folder is an addition.

It is off by default (`verify.rules.migrationsAppendOnly` defaults to `[]`). Enable it in `playbook.config.json`:

```json
{
  "verify": {
    "rules": {
      "migrationsAppendOnly": [{ "globs": ["supabase/migrations/**/*.sql"] }]
    }
  }
}
```

The diff is the same `base..HEAD` range the other diff-based rules use (the resolved base, `origin/main` by default). With no resolved base the rule reports nothing. There is no escape hatch: ship the change as a new migration.

Example failure output:

```text
[migrationsAppendOnly] Applied migration supabase/migrations/20260101_init.sql was modified; create a new migration instead of editing an applied one.
Evidence: modified: supabase/migrations/20260101_init.sql
Fix: Revert the change to supabase/migrations/20260101_init.sql and create a new migration instead of editing an applied one.
```

## `generatedFilesInSync`

Opt-in rule that catches a committed generated file left stale. Each entry names generator `inputs` and generated `outputs` (globs). When at least one changed file matches `inputs` and no changed file matches `outputs`, the entry fails once. Any change counts (added, modified, deleted), and a rename counts by both its old and its new path. A file that matches both lists counts as an output. The rule never runs the generator; it only reads the diff.

**Limit: only switch it on for generators whose output changes whenever an input changes**, for example an output that embeds a hash of its inputs. For any other generator, an input edit that leaves the output identical (a comment, whitespace, a field the generator ignores) fails anyway, and there is no escape hatch to silence it.

It is off by default (`verify.rules.generatedFilesInSync` defaults to `[]`). Enable it in `playbook.config.json`:

```json
{
  "verify": {
    "rules": {
      "generatedFilesInSync": [
        {
          "inputs": ["docs/roadmap/ROADMAP.json"],
          "outputs": ["exports/project-board.json"],
          "regenerate": "pnpm board:export"
        }
      ]
    }
  }
}
```

`regenerate` is optional; when set, the fix names that command. The diff is the same `base..HEAD` range the other diff-based rules use. With no entries or no resolved base the rule reports nothing and makes no git call.

Example failure output:

```text
[generatedFilesInSync] Generator input changed but the generated file was not regenerated: exports/project-board.json
Evidence: docs/roadmap/ROADMAP.json
Fix: Run: pnpm board:export
```

Without `regenerate` the fix reads `Regenerate exports/project-board.json and commit the result.`

## `requireTestRegistration`

Opt-in rule for repos whose CI runs an explicit list of test files: a new test that is not on any list would never run. Each entry names `tests` (globs for test files), `registries` (repo-relative paths of the files that list tests, such as `package.json` or a workflow) and optional `covered` globs (folders CI already runs as a whole).

A test file added in the diff, or renamed into the `tests` globs (the new path is checked), that matches no `covered` glob must appear in the text of at least one registry file. The match is the file's repo-relative path with forward slashes, found literally as a whole path: the text around it must not continue a longer path, so `xtests/a.test.ts`, `sub/tests/a.test.ts`, `tests/a.test.tsx` or `tests/a.test.ts.snap` does not count for `tests/a.test.ts`. A leading `./` (`./tests/a.test.ts`) is the same path and counts. A registry that is a directory means every file directly inside it (not subfolders). Registries are read from the working tree; a missing registry is skipped, and when none of an entry's registries exists the rule reports that once as a wrong config instead of failing every new test.

Only added files are checked, so tests that already exist without being listed are left alone; modified and deleted files never fail. The rule never runs any command.

It is off by default (`verify.rules.requireTestRegistration` defaults to `[]`). Enable it in `playbook.config.json`:

```json
{
  "verify": {
    "rules": {
      "requireTestRegistration": [
        {
          "tests": ["tests/**/*.test.mjs"],
          "registries": ["package.json", ".github/workflows"],
          "covered": ["tests/unit/**"]
        }
      ]
    }
  }
}
```

With no entries or no resolved base the rule reports nothing and makes no git call.

Example failure output:

```text
[requireTestRegistration] New test file is not listed in any CI test list, so CI would never run it.
Evidence: tests/new-feature.test.mjs
Fix: Add tests/new-feature.test.mjs to one of: package.json, .github/workflows (or cover its folder with a glob the config lists under "covered").
```

## `requireEmulationHarness`

Opt-in rule for repos that ship an app: every app must be fully emulatable by an agent on any device, so it can be tested without a person and a person can test it easily. Each entry names one `manifest` (a repo-relative path to a JSON file); use one entry per app or package. The standard and the manifest shape are in [`docs/EMULATION_HARNESS.md`](../EMULATION_HARNESS.md), and a template is in [`docs/templates/emulation-harness.example.json`](../templates/emulation-harness.example.json).

The manifest must be a JSON object with these sections:

- `testMode`: `enableWith` (non-empty text: how test mode is switched on), `productionGuard` (repo path of the file or test that proves it is off for real users; must exist) and `grantsRealEffects` (must be `false`).
- `stateJump`: `entry` (non-empty text: how to jump to a screen or state) and `index` (repo path of the file listing the jumpable screens or states; must exist).
- `mockServer`: `path` (must exist) and `writesLive` (must be `false`).
- `devices`: a list of `{ "name", "category" }` whose categories cover all of `iphone-small`, `iphone-large`, `ipad`, `android`, `desktop`, `safari-webkit` and `standalone` (extra categories are allowed).
- `playthrough`: `script` (must exist), `saves` (must include `screenshots`) and `checks` (must include `layout-shift` and `console-errors`).

Every path must be relative and stay inside the repo: `..` segments, absolute paths, drive letters and symlinks that leave the repo fail. The rule only reads the manifest and checks that the named paths exist; it never runs the harness, so it proves the harness is declared and present, not that it passes. It is not diff-based: an opted-in repo is checked on every run, and a missing or malformed manifest fails closed.

Each problem is one failure. The message starts with a stable code: `manifest-path-invalid`, `manifest-missing`, `manifest-invalid-json`, `manifest-not-object`, `field-missing`, `path-outside-repo`, `path-missing`, `test-mode-grants-real-effects`, `mock-server-writes-live`, `device-invalid`, `device-category-missing`, `playthrough-saves-missing` or `playthrough-check-missing`. The evidence is `<manifest>#<field>` and the fix is one line.

**Receipt (opt-in per entry).** Add `"requireReceipt": true` to make verify also require a fresh, green `emulation-receipt.v1` written by the app's own playthrough: optional `receipt` (path, default `.playbook/emulation-receipt.json`) and `uiPaths` (git pathspecs; a change there after the receipt's `appSha` makes it stale). Failure codes: `receipt-missing`, `receipt-invalid-json`, `receipt-invalid`, `receipt-path-invalid`, `receipt-manifest-mismatch`, `receipt-stale`, `receipt-device-category-missing`, `receipt-device-failed`, `receipt-device-engine-mismatch`, `receipt-cls-over-budget`, `receipt-console-errors`, `receipt-exit-status`, `receipt-screenshot-missing` and `receipt-screenshot-hash-mismatch`. Every code whose remedy is "run the playthrough again" ends its Fix on the exact command from the manifest (`playthrough.command`, else `node <playthrough.script>`) and says to run it after your last commit under `uiPaths` and before verify; with neither field the generic text stays. Details, writer helper and the freshness rule: [`docs/EMULATION_HARNESS.md`](../EMULATION_HARNESS.md#receipt-proof-the-playthrough-ran-opt-in-requirereceipt).

It is off by default (`verify.rules.requireEmulationHarness` defaults to `[]`; an empty list passes with no manifest). Enable it in `playbook.config.json`:

```json
{
  "verify": {
    "rules": {
      "requireEmulationHarness": [{ "manifest": "docs/emulation-harness.json" }]
    }
  }
}
```

Example failure output:

```text
[requireEmulationHarness] device-category-missing: No device covers the "ipad" category.
Evidence: docs/emulation-harness.json#devices
Fix: Add a device with category "ipad".
```

## `requireCoreReuse`

Opt-in rule that stops a new mode, screen or variant from being built as a second copy of the real core. Incident: Mazer Daily mode was specified as "the same game as Endless with only Daily values tweaked"; the lane added a second maze generator (`dailyMazeCore`, `dailyMazeToGameMaze`), a second screen and its own board sizing, so the tiles, board size, build-in and label differed from the real game. The fix is reuse with config only.

It is configured with the top-level `coreReuse` key of `playbook.config.json` (not under `verify.rules`) and runs only when `coreReuse.enabled` is `true`. `enabled` is required and must be the boolean `true` or `false`: a missing, `null`, string (`"true"`) or number (`1`) value is a `config-invalid` failure (script exit 2), never a silent off. Only an absent `coreReuse` key means "not opted in":

```json
{
  "coreReuse": {
    "enabled": true,
    "base": "origin/main",
    "cores": [
      { "id": "maze-generator", "paths": ["src/maze/**"], "description": "the one maze generator" },
      { "id": "game-screen", "paths": ["src/game/**"], "description": "the one game screen and board sizing" }
    ],
    "watch": ["src/**"],
    "patterns": [
      { "id": "second-generator", "identRegex": "MazeCore|ToGameMaze", "message": "a second maze generator", "core": "maze-generator" },
      { "id": "second-screen", "pathRegex": "(^|/)screens?/.*daily", "message": "a second game screen", "core": "game-screen" }
    ],
    "similarity": { "minTokenJaccard": 0.6, "minShapeJaccard": 0.85 },
    "justifications": "docs/core-reuse-justifications.json"
  }
}
```

- `cores`: each `{ id, paths: [globs], description }` names the real implementation. Files inside core paths are never checked.
- `watch` (default `["**"]`): globs where new variant code may appear. `ignore` (default tests, specs, `.d.ts`) lists globs never checked.
- `patterns`: `{ id, pathRegex?, identRegex?, flags?, message, core? }`. A path regex is tested against the file path, an identifier regex against the top-level names the file declares (functions, classes, consts, types, `export { }` lists); with both, both must match. Regexes are case-insensitive unless `flags` says otherwise.
- `similarity.minTokenJaccard` (default 0.6): comments are dropped, strings and numbers collapse to one marker each, identifiers split into lowercase words; a whole added file, or one of its top-level functions, at least this similar to a core file (or core function) is a finding. Files and functions under 20 distinct tokens are never compared. This signal reads names, so a copy whose identifiers were all renamed scores low; the shape signal below catches that.
- `similarity.minShapeJaccard` (default 0.85): a second signal that ignores names. The code is turned into a token sequence where every identifier becomes `I`, every string `S` and every number `N` (keywords and punctuation stay), cut into overlapping 8-token shingles; a whole added file, or one of its top-level functions, whose shingle set is at least this similar to a core file (or core function) is a finding. Only code with at least 80 shingles is compared, so small boilerplate (barrel files, short helpers) never trips it, and a core already flagged by the token signal is not reported twice. It catches a copy-and-rename of the core; a genuinely different implementation, and a config-only variant, stay clear.
- `justifications` (default `docs/core-reuse-justifications.json`): a JSON array (or `{ "entries": [] }`) of `{ file, reason, owner, expires: "YYYY-MM-DD" }`; `file` is a path or glob. An entry with a reason, an owner and an expiry not yet past suppresses that file (the expiry day still counts). The expiry may be at most 180 days from today (UTC; a constant, `MAX_JUSTIFICATION_DAYS`, not a config key, so a repo cannot loosen it): an entry further out, such as `9999-12-31`, is `justification-invalid` and suppresses nothing; renew a long-lived exception when it comes due. When several entries match one file the decision is deterministic and order-independent: an entry that is valid today beats one that is not (a broad expired `src/**` never shadows a valid entry for the exact file), then the most specific glob (most literal characters) wins, then the later expiry, then the entry listed first. With no valid entry, the same order picks the one reported. An expired entry (`justification-expired`), an entry missing reason or owner, with an impossible date such as `2026-02-31`, or past the 180-day horizon (`justification-invalid`) or an unreadable file (`justifications-unreadable`) is a finding and the original findings return.
- `base` (default `origin/main`; verify uses its own diff base when it has one): only files added versus the merge-base, renamed into place, or untracked are checked, never the whole tree. A pure or near-pure rename (git similarity of at least 90%) of a file that was already in a checked place (inside `watch`, outside every core path and `ignore`) is a move of existing code, not a new copy, and is not checked; the genuine copy (original kept, so git reports an add) is still checked. A rename out of a core path or out of a folder that was not watched, and a rename below 90% (rewritten code), still count as new. Uncommitted changes are untracked or unstaged, so git cannot pair them as a rename: stage or commit the `git mv` for the move to be recognised. The base must resolve, in verify and in the script alike: a ref that does not exist, or a shallow clone that shares no fetched history with the base (the default CI checkout), is a `core-reuse-base-unresolvable` failure in verify and exit 2 in the script, with one message that says to fetch full history (`git fetch --unshallow origin`, or `fetch-depth: 0` in CI) or set `coreReuse.base` (`--base`) to a ref that exists. It never passes silently and is never only a warning; there is no opt-out, because an opted-in repo that cannot see its diff base has nothing to check.

Finding codes (start of the message): `pattern-match`, `similar-to-core`, `similar-shape-to-core`, `justification-expired`, `justification-invalid`, `justifications-unreadable` and `config-invalid` (a present but wrong `coreReuse` block, including a missing or non-boolean `enabled`, fails closed rather than switching the rule off). Each names the core it duplicates and the fix: reuse that core with config only, or add a justification.

The same logic runs as a standalone script that a consumer can vendor unchanged (node 20, no install): `node scripts/core-reuse-check.mjs [--root <dir>] [--config <file>] [--base <ref>] [--now YYYY-MM-DD] [--json]`. Exit 0 clean (or not enabled), 3 findings, 2 config, base or usage error. In this repo `packages/engine/src/verify/coreReuseCheck.ts` is a byte-identical copy of the script, so the rule and the script cannot disagree; run `node scripts/core-reuse-check.mjs --sync-engine` after editing the script.

Example failure output:

```text
[requireCoreReuse] pattern-match: src/daily/dailyMazeCore.ts declares dailyMazeToGameMaze: a second maze generator (pattern second-generator; core maze-generator).
Evidence: src/daily/dailyMazeCore.ts
Fix: Reuse maze-generator with config only (pass the variant's values into the existing core), or add a justification { file, reason, owner, expires } to the justifications file.
```

## `requireAgentEntry`

Opt-in rule that keeps the generated Playbook block in the repo's agent instructions file current. Each entry has an optional `file` (repo-relative, default `AGENTS.md`) and an optional `command` (the Playbook command the block names, default `npx playbook`). The block sits between `<!-- PLAYBOOK:AGENT_ENTRY_START -->` and `<!-- PLAYBOOK:AGENT_ENTRY_END -->` and is rendered only from `playbook.config.json` and the emulation manifests it names; verify re-renders it and compares. `playbook join --write` adds the entry and writes the block (see [`docs/AGENT_ENTRY.md`](../AGENT_ENTRY.md) and [`docs/commands/join.md`](../commands/join.md)).

Failure codes: `agent-entry-path-invalid`, `agent-entry-file-missing`, `agent-entry-markers-missing`, `agent-entry-markers-invalid` and `agent-entry-stale`. The fix is always `<command> join --write` (or repair broken markers by hand). It is off by default (`verify.rules.requireAgentEntry` defaults to `[]`):

```json
{
  "verify": {
    "rules": {
      "requireAgentEntry": [{ "file": "AGENTS.md", "command": "npx playbook" }]
    }
  }
}
```

## `verify.rule.tests.required`

This rule enforces test coverage for CLI command modules and verify-rule modules that appear in the diff against the verify base (any changed file, not only newly added ones; it is a no-op without a resolved base).

Validation behavior:

- A changed file at `packages/cli/src/commands/<command>.ts` requires `packages/cli/src/commands/<command>.test.ts`, but only when that file is treated as a command module: its source must contain an `export const run<Name> = ...` export (matching `/export const run[A-Z]\w*\s*=/`). `*.test.ts` files and `index.ts` are skipped. A helper module without such an export is not checked, and a command module that exports its runner another way (for example `export function runX` or `export default`) escapes the rule.
- A changed `.ts` file at `packages/engine/src/verify/rules/<rule>.ts` requires `packages/engine/test/<rule>.test.ts` (no export check).

Example failure output:

```text
[verify.rule.tests.required] Missing test file for command: plan
Evidence: packages/cli/src/commands/plan.ts
Fix: Create packages/cli/src/commands/plan.test.ts
```
