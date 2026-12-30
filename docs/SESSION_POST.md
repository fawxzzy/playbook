# Session post: sessions tell the owner, he does not have to ask

Standing rule (2026-12-30): a session posts one line to its owner when it finishes, when it needs something only the owner can do, and when it has been quiet for over an hour with work unfinished. The Stop gate and the wake module enforce it from the same open-work record that stops stalls (`docs/OPEN_WORK.md`). The installed copy under `~/.claude` stays the source of truth; this repo holds a vendored, parity-checked copy in `integrations/claude-session-post/`.

## Why

On 2026-12-29 Finance went live at about 11 PM and Job finished at 4:33 PM, and neither said a word to the owner until asked. Both ended in a normal wrap, so no stall gate was involved: nothing made "tell him" part of finishing.

## The rule

1. **finish:** every item of the session's open-work record is done (the last one within 3 hours) -> one `PushNotification` call in that turn: `[project] done, N items. <evidence>`.
2. **need:** any item is parked for the owner (`open-work.mjs park --need "<exact thing>"`) -> one `PushNotification` call: `[project] needs you: <need>`.
3. **quiet:** unfinished items (open or parked), no real owner prompt and no post to him for 60 minutes -> the wake module submits a `[session-post]` prompt asking for one line; at most one per 3 hours.
4. A line is under 200 characters and leads with what the owner must do, else what finished. Never a secret, never a plan or queue approval.

## What enforces it

| Event | Enforced by | How |
| --- | --- | --- |
| finish, need | Stop hook `hooks/session-post-gate.cjs` | reads the record; if the current turn holds no `PushNotification` call that succeeded it blocks the final reply once per event key and names the line to send (plus ONE retry block per key, only when the push after the first block failed, so a dead push channel still ends in a ledger line; never a third block inside 6 h); a result that says "not sent", "disabled", an error or a non-zero exit does not count; no transcript to read = allow |
| quiet | wake module `skills/open-work-wake` (`quietDecide`, `maybeQuiet`) | no real owner prompt (`isOwnerText`) and no recorded post for `QUIET_MS` (60 min) with unfinished work, turn not running, 3 h cooldown, no draft in the prompt box -> submit the quiet prompt; the clock runs from his last real prompt or the last recorded post (real progress does not move it: the rule is "tell him when you go quiet", not "tell him when you stop working"); it is `quietSince(ownerAt, lastPostAt)`, never the end of a turn |

Both read `~/.claude/state/open-work/<session>.json`; a session with no record is not covered (the record is created from the `Understood: ... | Done means: ...` line). State: `state/session-post/<session>.json` (posted keys with `via` and `delivered`, blocked keys, `retried` keys), log `state/session-post.jsonl`. Kill switches: env `SESSION_POST=off|warn`, file `state/session-post/_off`, CLI `session-post.mjs off|on`. The gate fails open on any error.

## What it can and cannot prove

- It proves the session made the tool call and that the result was not a failure. It cannot see delivery: `PushNotification` has no receipt and skips itself when the owner is at the terminal. Reports say "posted", never "he was notified".
- **Observed 2026-12-30:** on the owner's machine the tool returns `Push not sent — mobile push is disabled in /config.` (three transcripts); no success text has been seen. Until the owner turns mobile push on, no post reaches his phone, and the gate then blocks once with a ledger fallback (`ledger.mjs add needs "<line>"` and `session-post.mjs mark --event <event> --via ledger-only`); the decision log row carries `undelivered`. Only the owner can switch mobile push on.
- A `session-post.mjs mark` writes its own state row for the event it names; the gate never counts a mark as a push, so a quiet mark can not satisfy a parked need (review #120 P2, test "a mark for ONE event").
- A `ledger-only` mark counts as a post for the quiet clock (a dead channel must not make an hourly prompt; the ledger line is where he sees it) and is recorded `delivered:false`, as is any mark whose `--via` says not sent, disabled or failed. The quiet prompt itself now tells the session to use `--via ledger-only` plus a ledger line when the push did not go out.
- Not covered, follow-ups: a session with no open-work record; a push sent before an item was parked still satisfies that item's key; an unknown prompt text counts as the owner and delays the quiet prompt by at most the hour.
- A finish key changes with every new contract line, so a new batch is announced again; a repeated reply in the same batch is not.
- A record's project tag comes from the working directory (Job's record said `.claude`), so the push tag is only as good as `begin --project`.

## Install

Copy `integrations/claude-session-post/` into `~/.claude` keeping the layout (`hooks/`, `scripts/`, `skills/`), register `hooks/session-post-gate.cjs` as a Stop hook beside `open-work-gate.cjs` in `settings.json`, and install the wake module from `integrations/claude-open-work/` (it carries the quiet rule). It needs the open-work package (`scripts/open-work-lib.cjs`).

## Parity

| Command | Checks |
| --- | --- |
| `node scripts/session-post-parity.mjs` | vendored files against the manifest (CI runs it through `test/scripts/session-post-parity.test.mjs`) |
| `node scripts/session-post-parity.mjs --installed [<home>]` | installed files against the manifest; SKIP when nothing is installed |
| `node scripts/session-post-parity.mjs --write --from [<home>]` | after the installed side changed on purpose: copy in, rewrite the manifest, commit both |

`scripts/claude-vendor-parity.mjs` is the shared core (`makeVendorPackage`); `open-work-parity.mjs` and `session-post-parity.mjs` are thin wrappers that only list their files. A new `~/.claude` package adds a file list, not another copy of the check. The quiet RULE lives only in the wake module (`quietDecide`); the lib shares the number (`QUIET_MS`) and a test fails when the two differ.

Tests: `test/scripts/session-post-parity.test.mjs` (manifest, drift, replays of the Finance and Job silences against the vendored hooks), the install-side `scripts/tests/session-post.test.mjs` (19 tests, includes the `settings.json` registration check and the real "Push not sent" result), and the wake module's `claude plugin test` suite (75 tests; the quiet rule's engine tests end every wake turn, which is what the first version missed).
