---
name: session-post
description: Tell Zac when a session finishes, needs him, or goes quiet over an hour. Use when a Stop hook says "[session-post]", when parking an item for Zac, or when finishing a batch. One PushNotification per event, never a status reply.
---

# session-post: sessions tell the owner, he does not have to ask

**Rule (Zac 2026-12-30).** A session posts to him when it (1) finishes, (2) needs something only he can do, or (3) has been quiet over an hour with work unfinished. The channel is the `PushNotification` tool (desktop, and the phone when Remote Control is connected; it skips itself when he is at the terminal, which is fine). Load it first: `ToolSearch select:PushNotification`.

**Delivery check (2026-12-30).** On this machine the tool answers `Push not sent — mobile push is disabled in /config.` until Zac turns mobile push on (only he can; `/config`). That text is NOT a post. The gate reads the tool RESULT: a push whose result says "not sent", "disabled", "failed", an error, or a `mark` command that exited non-zero does not count. When it fails, put the line where he will see it (`node ~/.claude/scripts/ledger.mjs add needs "<line>"`) and record it as not delivered: `session-post.mjs mark --event <event> --via ledger-only`.

**Root cause.** Finance went live about 11 PM and Job finished at 4:33 PM on 2026-12-29 and said so only in their own transcripts. Nothing made "tell him" part of finishing.

## How it is enforced

- **finish / need:** Stop hook `hooks/session-post-gate.cjs` reads the open-work record. All items done (finished within 3 h), or any item parked for Zac (`open-work.mjs park`): if the current turn holds no SUCCESSFUL PushNotification (or a `session-post.mjs mark` that exited 0) it blocks the final reply ONCE per event and tells you the one line to send. No transcript to read = it lets the turn end (it never guesses).
- **quiet:** the wake mod (`skills/open-work-wake`, `quietDecide`, the one copy of the rule) submits a `[session-post]` prompt when the owner has typed nothing AND nothing was posted to him for 60 min with open or parked items, at most once per 3 h. The clock starts at his last real prompt or the last recorded post, never at the end of a turn, so the wake mod's own work turns cannot reset it. Real progress (items done, record updates) does NOT move it: Zac's rule is "tell me when you go quiet", and quiet means no word to him, not no work. A `--via ledger-only` mark also counts for the clock (a dead push channel must not cause an hourly prompt). The prompt asks you to push one line, then record it: `mark --event quiet --via PushNotification` when it went out, or (push says "not sent", or the tool is missing) `ledger.mjs add needs "<line>"` and `mark --event quiet --via ledger-only`. Every mark row carries `delivered:true|false` (false for ledger-only and failed pushes), so an undelivered post is visible in state.
- Coverage is the open-work record, which the `Understood: ... | Done means:` line creates. A session with no record is not covered.

## What to send

One line under 200 characters, leading with what he must do, else what finished, with the proof word: `[Finance] needs you: type the SMS code Dice sends to your phone` / `[Finance] done, 3 items. PR 21 merged, deployed ccc23ca`. Never a secret, never a plan or queue approval.

## Commands (`node ~/.claude/scripts/session-post.mjs`)

- `show [--json]` what is due and what was posted; `test` dry-runs the Stop decision.
- `mark --event finish|need|quiet [--via "<how>"]` when the tool is missing or you told him another way; the gate trusts it.
- `off` / `on` kill switch for the gate and the quiet prompt. Env `SESSION_POST=off|warn`; file `state/session-post/_off`.

## Traps

- It requires a tool call whose RESULT is not a failure; the tool has no delivery receipt, so a success text is still not proof he saw it (the success text itself has never been observed on this machine). Say that plainly in reports; do not claim "he was notified".
- Limits (follow-ups): a session with no open-work record (no `Understood: ... | Done means:` line) is not covered; one successful push in a turn satisfies every due key even if it was sent before an item was parked.
- A finish key changes with every new batch (new contract line = new key), so a new task is announced again; a repeated reply in the same batch is not.
- Job's record project key was `.claude` (taken from cwd); the push tag uses the record project, so keep `begin --project <name>` right.

Tests: `node --test ~/.claude/scripts/tests/session-post.test.mjs` and `claude plugin test ~/.claude/skills/open-work-wake`. Playbook vendor copy: `integrations/claude-session-post/`; docs `docs/SESSION_POST.md`.
