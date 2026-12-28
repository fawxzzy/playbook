# `playbook join`

Make a repo agent-ready in one step: a `playbook.config.json` with the `requireAgentEntry` rule, a generated Playbook block in `AGENTS.md`, an emulation harness manifest stub and a CI workflow that runs verify. Background and decisions: [`docs/AGENT_ENTRY.md`](../AGENT_ENTRY.md).

## Usage

```bash
pnpm playbook join
pnpm playbook join --write
pnpm playbook join --check
pnpm playbook join --write --command "pnpm playbook"
pnpm playbook join --json
```

- No flag: dry run. Prints each planned action (`create`, `update`, `unchanged`, `exists`, `manual`, `blocked`) and the numbered next steps; writes nothing.
- `--write`: applies every `create` and `update` action. Idempotent: a second run reports only `unchanged` and `exists`.
- `--check`: exits `1` when the config entry or an agent block is stale (the files `requireAgentEntry` enforces); writes nothing.
- `--command <cmd>`: the command the block and workflow tell agents to run. Default: the `command` already in the config entry, otherwise detected from the lockfile (`pnpm-lock.yaml` gives `pnpm playbook`, `yarn.lock` gives `yarn playbook`, anything else `npx playbook`).
- `--json`: prints a `playbook-join.v1` object with `mode`, `command`, `actions`, `written` and `nextSteps` (in order).

Exit codes: `0` on success; `1` when an action is `blocked` or `--check` finds a stale file.

## Safety

- Text outside the `PLAYBOOK:AGENT_ENTRY` markers is never changed; BOM and CRLF line endings are kept.
- A config that is not canonical 2-space JSON is never rewritten: join reports `manual` with the exact entry to add.
- An existing `docs/emulation-harness.json` or `.github/workflows/playbook-verify.yml` is left as is (`exists`).
- Paths are resolved inside the repo; an entry `file` outside it is `blocked`.
