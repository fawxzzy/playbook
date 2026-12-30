# `playbook join`

Make a repo agent-ready in one step: a `playbook.config.json` with the `requireAgentEntry` rule, a generated Playbook block in `AGENTS.md`, an emulation harness manifest stub and a CI workflow that runs verify (skipped when another workflow already runs it). Background and decisions: [`docs/AGENT_ENTRY.md`](../AGENT_ENTRY.md).

## Usage

```bash
pnpm playbook join
pnpm playbook join --write
pnpm playbook join --check
pnpm playbook join --write --command "pnpm playbook"
pnpm playbook join --json
```

- No flag: dry run. Prints each planned action (`create`, `update`, `unchanged`, `exists`, `skipped`, `manual`, `blocked`) and the numbered next steps; writes nothing.
- `--write`: applies every `create` and `update` action. Idempotent: a second run reports only `unchanged`, `exists` and `skipped`.
- `--check`: exits `1` when the config entry or an agent block is stale (the files `requireAgentEntry` enforces); writes nothing.
- `--command <cmd>`: the command the block and workflow tell agents to run. Default: the `command` already in the config entry, otherwise detected from the lockfile (`pnpm-lock.yaml` gives `pnpm playbook`, `yarn.lock` gives `yarn playbook`, anything else `npx playbook`).
- `--json`: prints a `playbook-join.v1` object with `mode`, `command`, `actions`, `written` and `nextSteps` (in order). A `skipped` action also carries `covers`: `{ file, job, step }` of the existing workflow job that already runs verify.

Exit codes: `0` on success; `1` when an action is `blocked` or `--check` finds a stale file.

## Existing CI that already runs verify

`join --write` prints `skipped .github/workflows/playbook-verify.yml: <name> job "<id>" already runs verify` and does not write the workflow when another workflow under `.github/workflows/` (`*.yml` or `*.yaml`) already runs Playbook verify. `<name>` is the base file name of the covering workflow (`ci.yml`); with `--json` the action carries `covers: { file, job, step }`, where `file` is the repo-relative path (`.github/workflows/ci.yml`) and `step` is the step name or `null`. Rule, in one line: the workflow triggers on `pull_request`, `pull_request_target`, `push`, `merge_group` or `workflow_call`, and one of its job steps has a `run:` command that is Playbook verify.

- Counts as verify: `playbook verify` directly or through `npx`, `pnpm`, `pnpm exec`, `yarn`, `npm exec`, `bunx`, a `.bin/playbook` path or `node <path>/playbook`; `node <path>/playbook-runtime.mjs verify`; `npm|pnpm|yarn [run] playbook:verify`. Each shell command of a multi-line `run:` is read on its own.
- Does not count: comments, step or job names, `env` values, `echo` or `git commit` text, here-document bodies (`cat <<EOF ... EOF`, also `<<'EOF'` and `<<-EOF`), `npm run verify`, any other `playbook` subcommand (for example `join --check`), and a workflow that only runs on `schedule` or `workflow_dispatch`. The file is then generated as before.
- Does not count, because it cannot gate: a job or step whose `if:` is a literal false (`false`, `'false'`, `"false"`, `${{ false }}`, `${{false}}`, with or without a trailing comment); a job or step with a literal `continue-on-error: true` (or `${{ true }}`); a verify command followed by `|| true`, `|| :` or `|| exit 0`; a negated verify (`! playbook verify`, also after `then` or inside `bash -c`); a verify sent to the background with `&` (`playbook verify &`, `playbook verify & npm test`); a verify line that carries `--help`, `-h` or `--help=...` anywhere (it prints usage instead of checking the repo). An `&` that belongs to a redirection (`2>&1`, `>&2`, `&>file`, `<&0`) is not a background job, so `playbook verify --json 2>&1` still counts. Real conditions (`always()`, `github.event_name == ...`, `vars.*`, `matrix.*`) still count. The file is then generated.
- A workflow file that cannot be read with the supported YAML subset (anchors, flow-style jobs and the like) is treated as not found, so the file is still generated; delete it by hand if it duplicates the repo's own verify.
- Path and branch filters are not inspected: a workflow that runs verify only for some paths still counts.
- `join --check` is unchanged: it gates the config entry and the agent block only, so a `skipped` workflow is accepted. It does not require any verify workflow.
- An existing `.github/workflows/playbook-verify.yml` is still reported as `exists`, whatever else runs verify.
- When the file is generated, the job id is `playbook-verify` (name `Playbook verify`), never `verify`, so it cannot be mistaken for a repo's own required check of that name.

## Limits of the detector

The detector reads text; it does not run GitHub Actions. Where it is wrong, the direction decides what you see.

Verify runs but the detector cannot see it. join still writes the file (the safe direction: one extra workflow, delete it by hand if it duplicates your own):

- A composite action or a remote reusable workflow (`uses: ./.github/actions/x`, `uses: org/repo/.github/workflows/v.yml@main`) that runs verify inside. Only `run:` lines of this repo's workflow files are read.
- A workspace-filtered or package-qualified call: `pnpm --filter app playbook verify`, `npx -p <pkg> playbook verify`.
- YAML outside the supported subset (anchors, aliases, tags, tab indentation), and `run:` values built from variables.
- A negated or backgrounded verify that the script still checks: `if ! playbook verify; then exit 1; fi`, `playbook verify & wait $!`. Every negation and every background `&` is treated as cannot-gate.

Verify is counted but may not gate. join then skips the file, so the repo can end up without a running verify; these are judged too costly to model and are listed instead of fixed:

- A `workflow_call`-only workflow that no other workflow calls.
- `pull_request` with `types: [closed]` only, and branch or path filters that keep the workflow from running on the PRs you care about.
- An `if:` that is false only at run time (a literal false is handled, see above), `set +e` or a `trap` earlier in the script, and `|| <anything else>` that swallows the exit code (only `|| true`, `|| :` and `|| exit 0` are recognised).
- A verify piped into another command (`playbook verify | tee verify.log`): without `pipefail` the step takes the last command's exit code. GitHub's default `bash -e` has no `pipefail` (`shell: bash` does); the detector does not read `shell:` or `set -o pipefail`, so every piped verify still counts.
- A workflow that is disabled in the repository settings, and a check that the branch ruleset does not require.

`join --check` looks at none of this: it never requires a verify workflow.

## Safety

- Text outside the `PLAYBOOK:AGENT_ENTRY` markers is never changed; BOM and CRLF line endings are kept.
- A config that is not canonical 2-space JSON is never rewritten: join reports `manual` with the exact entry to add.
- An existing `docs/emulation-harness.json` or `.github/workflows/playbook-verify.yml` is left as is (`exists`).
- `.github/workflows/playbook-verify.yml` is not generated when another workflow visibly runs verify as a gating step (`skipped`, see "Existing CI that already runs verify" and "Limits of the detector"), so a repo does not get a second verify job next to the one it already requires.
- Paths are resolved inside the repo; an entry `file` outside it is `blocked`.
