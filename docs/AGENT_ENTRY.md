# Agent entry

Playbook is the shared layer every repo and every AI agent reads and calls. A repo exposes it through one place: a generated block in its agent instructions file (`AGENTS.md` by default). Any agent that reads `AGENTS.md` (Claude Code, Codex-style tools, Cursor and others) learns from that block what Playbook is for in this repo, the one command to run (`verify`), the rules verify enforces here, where config and generated state live, and what never to do.

## Join a repo in one step

```bash
npx playbook join          # dry run: prints the plan, writes nothing
npx playbook join --write  # applies the plan
npx playbook join --check  # exit 1 when the config entry or the block is stale
```

`join` plans four files from the templates in [`templates/agent-entry/`](../templates/agent-entry/):

| File | What join does |
| --- | --- |
| `playbook.config.json` | Creates it with the defaults and `verify.rules.requireAgentEntry` on; adds the entry to an existing canonical (2-space JSON) config; reports `manual` with the exact entry to add for any other formatting, and `blocked` when it is not a JSON object. |
| `AGENTS.md` | Creates it, appends the block, or rewrites only the text between the markers. Text outside the markers is never touched; BOM and CRLF line endings are kept. Broken markers are `blocked`. |
| `docs/emulation-harness.json` | Writes a stub (a copy of [`docs/templates/emulation-harness.example.json`](./templates/emulation-harness.example.json)) when absent. It is not enforced until listed in `verify.rules.requireEmulationHarness`. |
| `.github/workflows/playbook-verify.yml` | Writes a CI workflow when absent: install (when `package.json` exists), the app playthrough (when its script exists), then `verify --ci --json`. Not written (`skipped`, with the job named in the output) when another workflow in `.github/workflows/` already runs verify. |

Existing manifest and workflow files are left as they are, and the workflow is not generated when the repo's own CI already runs verify. Rerunning `join --write` on a joined repo changes nothing. Full reference: [`docs/commands/join.md`](./commands/join.md).

## The block

The block sits between `<!-- PLAYBOOK:AGENT_ENTRY_START -->` and `<!-- PLAYBOOK:AGENT_ENTRY_END -->`, each on its own line. Its first body line carries the format version (`agent-entry.v1`). It is rendered only from `playbook.config.json` and the emulation manifests it names, so the opt-in rule `requireAgentEntry` (see [`docs/REFERENCE/verify-rules.md`](./REFERENCE/verify-rules.md#requireagententry)) fails verify with `agent-entry-stale` when the committed block differs from a fresh render. The fix is always `<command> join --write`.

The block does not carry live patterns. The top recurring failure patterns come from a machine-local work-event log, so a block that embedded them could not be re-rendered in CI, and every joined repo would go `agent-entry-stale` whenever the counts moved. Agents get the top patterns when work is dispatched instead: the coordinator pastes the output of `work-events.mjs agent-brief --repo <repo>` (the top 3 failure classes) into every lane-worker, reviewer and project-batch brief. `playbook patterns` stays the on-demand command for anyone who wants the full list.

## Connecting an external agent

The one command is `<command> verify --json` at the repo root, with Playbook installed repo-locally (see [`docs/CONSUMER_INTEGRATION_CONTRACT.md`](./CONSUMER_INTEGRATION_CONTRACT.md)). One `verify` run covers the merge gate, the emulation harness and receipt (`requireEmulationHarness` / `requireReceipt`) and the agent entry (`requireAgentEntry`). The Playbook repo ships no MCP server; a Claude-side read-only MCP wrapper spawns this same CLI, so its output is identical to the CLI's.

## Decisions

- **A new `join` command, not an `init` extension.** `init` writes by default (flipping that would break callers and the `status` next actions), scaffolds the heavier governance set, and `--force` overwrites whole files. `join` is dry-run by default, idempotent, and only ever edits inside its markers.
- **The check is an opt-in verify rule.** `requireAgentEntry` makes one `verify` the single gate. `join --check` checks only the files the rule owns (config entry and block).
- **Stable markers, versioned body, no CLI version or timestamp in the block.** A version or time in the block would make every joined repo stale on each Playbook release.
- **The emulation stub is written but not enabled.** Enabling it on join would turn verify red in a repo with no harness yet; the workflow runs the playthrough only when its script exists.
- **No new MCP surface.** The existing read-only MCP wrapper already spawns the CLI, so verify, receipt and agent-entry results reach MCP clients unchanged once its runtime is pinned to a release with this rule. A `playbook mcp` stdio server is deferred until an external agent actually needs MCP.
- **The workflow is skipped, not duplicated, when CI already runs verify (2026-12-30).** Mazer, Web and Fitness each deleted the generated `playbook-verify.yml` by hand right after `join --write` because their own CI already ran verify; a second job for the same purpose doubles CI minutes and can sit next to a required check of the same name. join now reads the existing workflows (a small built-in YAML subset reader; no new dependency) and reports `skipped` with the file and job. It counts a workflow only when a parsed `run:` command is Playbook verify and nothing visible switches it off or lets it pass on failure (a literal-false `if:`, `continue-on-error: true`, an `||` fallback that does not end the step failing such as `|| true` or `|| echo failed`, `verify && x` with more commands after it, `set +e`, a piped `verify | tee` without pipefail, a subshell, a step shell other than bash or sh, a negated `! playbook verify`, a backgrounded `playbook verify &`, a `--help`/`-h` line, a here-document body, a comment, a name and an echo do not count). An unreadable workflow counts as not found, and so does a verify that runs only inside a composite action or a remote reusable workflow (only this repo's own `run:` lines are read): join still writes the file, so that failure is one extra workflow. The other direction is a known limit: a verify that never gates for a reason the detector cannot see (a `workflow_call`-only file nobody calls, a `pull_request` filter of `types: [closed]`, a branch filter, an `if:` that is false only at run time, a Windows job on its default pwsh shell) still counts, so join skips the file; see "Limits" in `docs/commands/join.md`. `join --check` still gates only the config entry and the block. The generated job id is also `playbook-verify` instead of `verify`.
- **The committed block stays free of live patterns (2026-12-30).** Top recurring patterns come from a machine-local work-event log. `buildAgentEntryModel(repoRoot, config, entry)` then `renderAgentEntryBlock(model)` (`packages/engine/src/agentEntry/agentEntry.ts`) is a pure function of `playbook.config.json` and the emulation manifest, and `requireAgentEntry` re-renders in CI and compares; a block carrying patterns would be stale in CI whenever the log moved. Patterns reach agents through the dispatch brief (`work-events.mjs agent-brief`), and `playbook patterns` stays the on-demand command. No code change; the block template and `agent-entry.v1` are unchanged.
- **Small surface on purpose.** One command, one rule, one template folder; nothing else was added.
