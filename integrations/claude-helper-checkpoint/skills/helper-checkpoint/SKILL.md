---
name: helper-checkpoint
description: Use when dispatching or resuming a helper (lane-worker, reviewer, any Agent) or when a prompt says HELPER SILENT / HELPER ENDED WITH NO REPORT. Helpers leave a checkpoint trail so a dead one resumes where it stopped instead of from zero.
---

# helper-checkpoint: a dead helper resumes, it is not redone

**Why (Zac 2026-12-30, "helpers checkpoint progress early so a dead one resumes where it stopped").** Helpers died or stalled with their progress only in their own context: Mazer logo worker, Finance card helper, Mazer server helper (90 min no progress). The parent had no worktree, branch, files or next step to resume from.

## What happens automatically (hook `hooks/helper-checkpoint.cjs`)
Inside a helper only (hook input carries `agent_id`; the main thread writes nothing). Record `state/helper-checkpoints/<agent_id>.json`, created at SubagentStart or the first tool call:
- cwd and git branch/head, files edited (<=30), last 8 commands with ok/FAIL, commits, pushes, PR numbers (only from `gh pr create|merge|ready|edit` output), last 10 notes.
- SubagentStop marks it done and keeps the last message; an empty last message = "ended with no report".
- SubagentStart injects the checkpoint rule into the helper's own context.
- At the parent's next prompt (UserPromptSubmit, SessionStart): a helper with no tool call for 30 min (`HELPER_SILENT_MIN`) or one that ended empty is named once or twice (max 2) with its branch, last command, last note and the resume command.

## What the helper does (one line, in every brief)
Within its first 5 tool calls and after every milestone (worktree ready, tests green, pushed, PR opened, decision made) and before any long wait:
`node ~/.claude/scripts/helper-checkpoint.mjs note --step "<what is done>" --next "<what is next>" [--evidence "<sha or PR>"]`
It never needs its own id: the hook reads the command and files the note under it. `--step` needs >= 8 characters (exit 2 otherwise). Briefs carrying the line: `agents/lane-worker.md` (Step 00b), `agents/reviewer.md`, `skills/project-batch/SKILL.md`.

## When a prompt says HELPER SILENT or ENDED WITH NO REPORT
1. `node ~/.claude/scripts/helper-checkpoint.mjs show <id>` (or `list`, `stale`). It may be inside one long command (the message names it).
2. Dead: `TaskStop` it, then `node ~/.claude/scripts/helper-checkpoint.mjs resume <id>` and put that output in the replacement's brief together with the original `## Spec (verbatim)` and `## Must-be-true` blocks.
3. The replacement verifies first (git status, git log -3, gh pr view), never redoes a finished step, continues from the last NEXT, and leaves its own note within 5 tool calls.
4. A helper with 10+ calls and no notes broke the rule: the resume brief says so; mention it in the report.

## CLI
`helper-checkpoint.mjs list [--all] [--session sid] | show <id> | stale [--min N] | resume <id> [--json] | note --step .. [--next ..] [--evidence ..] [--agent id] | off | on | status` (ids: 6+ character prefix).

## Switches and limits
- Off: env `HELPER_CHECKPOINT=off` or file `state/helper-checkpoints/_off` (`helper-checkpoint.mjs off`). Fails open on any error. Log `state/helper-checkpoints.jsonl` (start / first-call / note / stop / silent / ended-empty).
- Parallel tool calls of one helper can race on its file (last write wins; one file or command row may be lost).
- A helper inside one very long command looks silent for that time.
- Not changed: the open-work gate still trusts a running helper for 90 min (`open-work-lib.cjs` HELPER_MAX_MS). Follow-up: consult checkpoints there.
- Context exhaustion is already handled by `auto-rotate` (`handoffs/agents/rotate-<id>.md`); this covers killed, silent and empty-ended helpers.
- Seen live 2026-12-30 (probe helper): subagent hook input carries `agent_id`/`agent_type` and the PARENT's `session_id`; SubagentStart/PostToolUse/SubagentStop all fire and UserPromptSubmit `additionalContext` reaches the parent.
- Seen live 2026-12-30: a helper's report is delivered through a `SubagentHandback` tool call, so SubagentStop `last_assistant_message` is EMPTY even for a helper that reported. The hook counts the handback (`handedBack`); ended-with-no-report means no message AND no handback. The handback `tool_input` shape is inferred from its first non-empty string value.

Test: `node --test ~/.claude/scripts/tests/helper-checkpoint.test.mjs`.
