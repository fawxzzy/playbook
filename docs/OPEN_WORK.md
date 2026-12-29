# Open work: never end a turn with work left

Standing rule (2026-12-29): a session's own "Done means" list is a record, and a Stop gate refuses to end a turn while an item on it is open and nothing runs or will wake the session. A wake resumes any idle session that still has open items. The rule, the gate, the wake and the skill ship in this repo as a vendorable package: `integrations/claude-open-work/`.

## The rule

1. Every multi-step task starts with one contract line: `Understood: <what> | Done means: <item>; <item>; ...`.
2. That line seeds the open-work record of the session, one item per `;`.
3. The session may not end a turn while any item is `open`, unless one of these holds:
   - a subagent or workflow is running (trusted up to 90 minutes with no item changing), or a plain shell or monitor is running (30 minutes);
   - a wake is scheduled within 30 minutes (a session cron or a `ScheduleWakeup` row; a 3-hourly watch cron does not count);
   - every open item is parked for the person (`park`, only for a step only they can do), or every item is done;
   - the gate already blocked twice for the same unchanged item set within 30 minutes (`gate-exhausted`); the wake then owns the session.
4. An item is closed with evidence (`done <id> --evidence "<proof>"`): a PR number and state, a command result, a file path. A bare "done" is refused.
5. Waiting on a plan, a queue, a batch or an approval is not a person's step; `park` refuses it.

## The three stall classes it closes

Found on 2026-12-29 in three sessions that each ended a turn "waiting" while work was left and nothing woke them.

| Class | What happened | Closed by |
|---|---|---|
| Turn ends "waiting" with no running helper | Playbook 09:42 UTC: reply said all re-pins merged, no action needed; six items were still open, zero helpers, only the 3-hourly watch cron. Job 04:20 UTC: reply asked the person to approve a fill queue that needed no approval. The old reply-text gate passed both. | Stop gate: judges the record, never the wording. |
| A background helper stops or goes silent while children still look like running work | Mazer 07:35 UTC: "Waiting on: two background shells carried over from before the clear". The shells were dead and silent. | Shells stop counting after 30 minutes with no item progress; the wake resumes the idle session. |
| Resume after `/clear` with no Next list | The handoff carried no plan, so the new context had nothing to resume. | SessionStart hook adopts the record into the new session id and prints the open items; a handoff can render an `Open work` section from the record (`handoffSections` in the lib). |

## The record

`<home>/state/open-work/<session id>.json`, written by `scripts/open-work.mjs` and the gate:

```json
{
  "v": 1,
  "sid": "ccb117ac-0000",
  "project": "playbook",
  "cwd": "C:/x/playbook",
  "doneMeans": "gate merged; wake mod installed; proof shown",
  "seedKey": "<hash of the contract line>",
  "items": [
    { "id": "i1", "text": "gate merged", "state": "open", "since": "2026-12-29T09:00:00.000Z" },
    { "id": "i2", "text": "wake mod installed", "state": "done", "evidence": "register.test.ts 46 pass", "doneAt": "..." },
    { "id": "i3", "text": "type the SMS code", "state": "zac", "need": "type the SMS code Dice sends to the phone" }
  ],
  "gate": { "hash": "<open item set>", "n": 0, "at": 0, "helperSince": 0 },
  "updated": "2026-12-29T09:00:00.000Z"
}
```

- `state` is `open`, `zac` (parked for the person) or `done`. At most 12 items; item text is clipped to 240 characters.
- The record is created from the contract line found in the session transcript, or by `open-work.mjs begin`.
- Records untouched for 14 days are pruned by the SessionStart hook.

CLI (`node scripts/open-work.mjs <cmd>`, session id from `CLAUDE_CODE_SESSION_ID`): `begin --done-means "a; b"`, `add "<item>"`, `done <id|--all> --evidence "<proof>"`, `park <id> --need "<exact thing>"`, `reopen <id>`, `show [--json] [--all]`, `off` and `on` (kill switch).

## Gate behaviour (`hooks/open-work-gate.cjs`, Stop hook)

- No record, all items done, or all open items parked: allow.
- Open item and a helper running (see the limits above): allow, reason `helper`.
- Open item and a wake within 30 minutes: allow, reason `wake`.
- Otherwise block with the open items and the exact commands to continue, close, park or schedule. At most 2 blocks per unchanged item set per 30 minutes; after that `gate-exhausted` allows the stop and the wake takes over.
- It never judges reply text. It never throws: any error is exit 0 with no output (fail open). Every decision is appended to `<home>/state/open-work-gate.jsonl`.
- Switches: env `OPEN_WORK_GATE=off|warn`, `open-work.mjs off`, or the file `<home>/state/open-work/_off`.
- It runs beside any reply-text Stop hook; any block wins and the two share no state.

## Wake behaviour (`skills/open-work-wake`, a Claude Code plugin module)

A tick every 60 seconds and one 1.5 seconds after each main turn end decide whether to submit ONE resume prompt. It wakes only when all hold: the record of the current session id has an `open` item; no main turn is running and the main loop has been idle at least 8 minutes; no busy subagent (a running agent holds the wake until 90 minutes idle, a running shell or monitor until 25 minutes); the prompt draft is empty; 15 minutes since the last wake; fewer than 3 wakes in the rolling hour; no kill switch (env `OPEN_WORK_WAKE=off` or the `_off` file). Items parked for the person never wake it. The decision log is `<home>/state/open-work-wake.log`; `decide()` is pure and covered by 46 tests in `register.test.ts`.

## Install in a consumer repo or session

The package keeps the install layout, so copying is a straight merge of `integrations/claude-open-work/` into the Claude home (`~/.claude`):

1. Copy `hooks/`, `scripts/` and `skills/` over (plain Node files, no dependencies).
2. Register the two hooks in `settings.json`:

   ```json
   {
     "hooks": {
       "Stop": [{ "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/open-work-gate.cjs" }] }],
       "SessionStart": [{ "hooks": [{ "type": "command", "command": "node ~/.claude/hooks/open-work-start.cjs" }] }]
     }
   }
   ```

3. For the wake, enable the `skills/open-work-wake` module and set the `HOME` constant at the top of `hooks/register.ts` to the real home. That is the only install-specific edit; the parity check treats `register.ts` and `register.test.ts` as machine-local.
4. Put the rule in the project or global instructions: start every multi-step task with `Understood: <what> | Done means: <items>`, and close or park every item before the final reply.
5. Optional: have the handoff writer call `handoffSections(sidPrefix)` from `open-work-lib.cjs` so the handoff never has an empty Intent.

Test hook: env `OPEN_WORK_HOME` replaces `~/.claude` for the lib, the hooks and the CLI.

## Parity: the vendored copy cannot silently diverge

`integrations/claude-open-work/MANIFEST.json` lists each vendored file with its sha256 and size. The installed copy under `~/.claude` is the source of truth; the vendored copy is a byte-identical snapshot of it.

| Command | Checks |
|---|---|
| `node scripts/open-work-parity.mjs` | vendored files against the manifest (what CI runs, via `test/scripts/open-work-parity.test.mjs`): changed byte, missing file, extra file, line-ending rewrite |
| `node scripts/open-work-parity.mjs --installed [<home>]` | installed files against the manifest; SKIP when nothing is installed; run it on a machine with the install |
| `node scripts/open-work-parity.mjs --write --from [<home>]` | after the installed side changed on purpose: copy the files in and rewrite the manifest; commit both |

`.gitattributes` marks the folder `-text` so a checkout never rewrites line endings. The same test file also runs the vendored hooks and CLI in a temporary install: replays of the three stalls above (blocked), a session that was blocked, closed its item with evidence and was then allowed to stop, and the helper, wake, garbage-input and kill-switch paths.

`scripts/tests/open-work.test.mjs` (vendored for provenance) is the install-side suite: 15 tests, including the same replays against the real reply-text gate. It needs `hooks/stop-wrap.cjs` and so runs only on the machine that has it: `node --test ~/.claude/scripts/tests/open-work.test.mjs`.
