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

`join --write` prints `skipped .github/workflows/playbook-verify.yml: <file> job "<id>" already runs verify` and does not write the workflow when another workflow under `.github/workflows/` (`*.yml` or `*.yaml`) already runs Playbook verify. Rule, in one line: the workflow triggers on `pull_request`, `pull_request_target`, `push`, `merge_group` or `workflow_call`, and one of its job steps has a `run:` command that is Playbook verify.

- Counts as verify: `playbook verify` directly or through `npx`, `pnpm`, `pnpm exec`, `yarn`, `npm exec`, `bunx`, a `.bin/playbook` path or `node <path>/playbook`; `node <path>/playbook-runtime.mjs verify`; `npm|pnpm|yarn [run] playbook:verify`. Each shell command of a multi-line `run:` is read on its own.
- Does not count: comments, step or job names, `env` values, `echo` or `git commit` text, `npm run verify`, any other `playbook` subcommand (for example `join --check`), and a workflow that only runs on `schedule` or `workflow_dispatch`. The file is then generated as before.
- A workflow file that cannot be read with the supported YAML subset (anchors, flow-style jobs and the like) is treated as not found, so the file is still generated; delete it by hand if it duplicates the repo's own verify.
- Path and branch filters are not inspected: a workflow that runs verify only for some paths still counts.
- `join --check` is unchanged: it gates the config entry and the agent block only, so a `skipped` workflow is accepted. It does not require any verify workflow.
- An existing `.github/workflows/playbook-verify.yml` is still reported as `exists`, whatever else runs verify.
- When the file is generated, the job id is `playbook-verify` (name `Playbook verify`), never `verify`, so it cannot be mistaken for a repo's own required check of that name.

## Safety

- Text outside the `PLAYBOOK:AGENT_ENTRY` markers is never changed; BOM and CRLF line endings are kept.
- A config that is not canonical 2-space JSON is never rewritten: join reports `manual` with the exact entry to add.
- An existing `docs/emulation-harness.json` or `.github/workflows/playbook-verify.yml` is left as is (`exists`).
- `.github/workflows/playbook-verify.yml` is not generated when another workflow already runs verify (`skipped`, see below), so a repo never gets a second verify job next to the one it already requires.
- Paths are resolved inside the repo; an entry `file` outside it is `blocked`.
