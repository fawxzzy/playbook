# Helper checkpoint: a dead helper resumes where it stopped

Standing rule (2026-12-30): every helper (a subagent: lane-worker, reviewer, any Agent) leaves a checkpoint trail from its first tool call. The parent is told when a helper goes silent or ends with no report, and a replacement starts from the record, not from zero.

## Why

Finding 4 of the 2026-12-30 coordination review: helpers died or ran out of context and the parent had nothing to resume from. Cases named: the Mazer logo worker, the Finance card helper, and the Mazer server helper (90 minutes without progress). Root cause: a helper's progress (worktree, branch, files, last command, next step) lived only in its own context. `auto-rotate` already hands off a context-exhausted lane-worker; nothing covered a helper that was killed, went silent, or ended empty.

## What the hook does (`hooks/helper-checkpoint.cjs`)

Records exist only for events that carry `agent_id` (inside a helper); the main thread writes nothing. One record per helper: `state/helper-checkpoints/<agent_id>.json`.

| Event | Effect |
| --- | --- |
| SubagentStart | creates the record; injects the checkpoint rule into the helper's own context (`additionalContext`) |
| PostToolUse / PostToolUseFailure (inside a helper) | cwd, git branch and head (probed once per cwd), files edited (30 at most), last 8 commands with ok or FAIL, commits, pushes, PR numbers (only from `gh pr create`, `merge`, `ready`, `edit` output), notes, hand-back |
| SubagentStop | marks it stopped, keeps the last message; no message and no hand-back = ended with no report |
| UserPromptSubmit, SessionStart | names this session's helpers that made no tool call for 30 minutes (`HELPER_SILENT_MIN`) or ended with no report, at most twice each, with branch, last command, last note and the resume command; SessionStart also adopts unstopped helpers of the same folder after a `/clear`; records older than 7 days are deleted |

A note is `node ~/.claude/scripts/helper-checkpoint.mjs note --step "<done>" --next "<next>" [--evidence "<sha or PR>"]`. The hook reads the command, so the helper never needs its own id. The briefs (`agents/lane-worker.md` Step 00b, `agents/reviewer.md`, `skills/project-batch/SKILL.md`) ask for the first note within 5 tool calls and one after each milestone.

CLI: `node ~/.claude/scripts/helper-checkpoint.mjs list|show|stale|resume|note|off|on|status`. `resume <id>` prints the brief for a replacement: helper meta, worktree and branch, its notes, files, commits, pushes, PRs, last commands, its last message, and the rules (verify git first, never redo a finished step, continue from the last NEXT). Kill switches: env `HELPER_CHECKPOINT=off`, file `state/helper-checkpoints/_off`. The hook fails open on any error. Log: `state/helper-checkpoints.jsonl`.

## Live finding

A probe helper (2026-12-30) showed the hooks fire in the real harness with the parent's `session_id`, and that a helper's report is delivered through a `SubagentHandback` tool call, so `last_assistant_message` is empty even for a helper that reported. The first version read every helper as "ended with no report"; the hook now counts the hand-back (regression test in the install-side suite).

## What it cannot prove

- The open-work gate still trusts a running helper for 90 minutes (`HELPER_MAX_MS`); the follow-up is to consult the checkpoints there so a silent helper stops counting earlier.
- A helper inside one very long command looks silent for that time; the message names the command.
- Parallel tool calls of one helper can race on its file (last write wins; one file or command row may be lost).
- The hook costs one node start per tool call in every session.
- Redaction is pattern based, not proof. Commands, notes and evidence are scrubbed before they are stored or echoed (keys named like `*token*`, `*password*`, `*secret*`, `*key*` with `=` or `:`, JSON keys, `--token x` flags, `Authorization`, `Bearer`/`Basic`, `user:pass@` URLs, and the `sk-`, `ghp_`, `github_pat_`, `xox`, `AKIA` and JWT shapes). A secret in a form not listed here is stored as typed; tell the helper not to put secrets in commands.
- Context exhaustion is `auto-rotate`'s job (`handoffs/agents/rotate-<id>.md`); this covers killed, silent and empty-ended helpers.
- Hooks reach cli sessions that hot-reload; sdk-cli sessions and `/clear` do not reload them.

## Where it lives

The installed side (`~/.claude`) is the source of truth. `integrations/claude-helper-checkpoint/` is a byte-identical copy checked against `MANIFEST.json` by `node scripts/helper-checkpoint-parity.mjs` (shared core `scripts/claude-vendor-parity.mjs`).

| Command | Use |
| --- | --- |
| `node scripts/helper-checkpoint-parity.mjs` | vendored files against the manifest (CI runs it through `test/scripts/helper-checkpoint-parity.test.mjs`) |
| `node scripts/helper-checkpoint-parity.mjs --installed [<home>]` | installed files against the manifest; SKIP when nothing is installed |
| `node scripts/helper-checkpoint-parity.mjs --write --from [<home>]` | after the installed side changed on purpose: copy in, rewrite the manifest, commit both |
