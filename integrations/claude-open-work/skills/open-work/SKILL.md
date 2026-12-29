---
name: open-work
description: Anti-stall rule (Zac 2026-12-29). A session's own "Done means" list is a record; a Stop gate refuses to end a turn while items are open and nothing runs or will wake the session. Use at the start of any multi-step task, when the gate blocks, or when parking a step only Zac can do.
---

# open-work: never end a turn with work left

**Rule.** Every multi-step task starts with the contract line `Understood: <what> | Done means: <item>; <item>; ...`. That line seeds a record (`~/.claude/state/open-work/<session>.json`, one item per `;`). The Stop hook `hooks/open-work-gate.cjs` then refuses to end a turn while any item is open, UNLESS one of these holds:

1. a subagent/workflow is running (allowed up to 90 min with no item changing), or a plain shell/monitor (30 min);
2. a wake is scheduled within 30 min (a session cron or `ScheduleWakeup` row);
3. every open item is parked for Zac (`park`), or all items are done;
4. the gate already blocked twice for the same unchanged item set in 30 min (`gate-exhausted`); then the wake mod `open-work-wake` resumes the idle session.

A `/clear` or compact keeps the record (SessionStart `open-work-start.cjs` adopts it by `CLAUDE_PID`) and the handoff gets an `## Open work` section plus a generated Intent, so a resume never starts with no plan.

## Commands

`node ~/.claude/scripts/open-work.mjs <cmd>` (session id from `CLAUDE_CODE_SESSION_ID`):

- `begin --done-means "a; b; c" [--project p]` seed by hand (the contract line does it automatically)
- `add "<item>"` an item discovered mid-task
- `done <id|--all> --evidence "<proof>"` evidence must be real (PR number, sha, test count; "done" is refused)
- `park <id> --need "<exact thing only Zac can do>"` for example "type the SMS code Dice sends to his phone". A plan, queue, batch or phase approval is NOT a Zac step and is refused (Zac 2026-12-22: prompt-free work first, one fill batch runs without waiting)
- `reopen <id>`, `show [--json] [--all]`, `off` / `on` kill switch

## When the gate blocks

Do the next open item now. Do not reply with a status. Close items with evidence as they finish. If the true state is "waiting on a worker", run the worker (or `Monitor`/`ScheduleWakeup` to a named time) and then end the turn; the gate allows it.

## Traps

- Not a reply-text judge: it ignores wording. "No action needed" with items open still blocks.
- Foreign or carried-over shells stop counting after 30 min with no item progress (the Mazer 07:35 stall waited on shells that never woke it).
- Fails open on any error. Log of every decision: `~/.claude/state/open-work-gate.jsonl`. Env `OPEN_WORK_GATE=warn|off`, file `state/open-work/_off`.
- Home sessions (Mazer, Playbook, Job, Finance) stay open at closeout: mark their items done with evidence, then the gate lets the turn end.

Tests: `node --test ~/.claude/scripts/tests/open-work.test.mjs` (includes replays of the three real 2026-12-29 stalls). Root cause and design: ledger fact 2026-12-29 (Playbook).
