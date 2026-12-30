# Card log: an approval card must leave a trace, and no answer is not a yes

Standing rule (2026-12-30): every `AskUserQuestion` card is logged when it opens and when it closes. A card that closes with no answer, or is still open when the owner types something else, is not a decision: the session re-asks in plain text and parks the item for him. A clicked option is a card answer, never his typed words (see `docs/ZAC_WORDS.md`).

## Why

Finding 1 of the 2026-12-30 coordination review: approval cards sent to PC sessions closed before the owner answered, so his words never arrived (Mazer leaderboard titles and "keep going", Playbook "finish everything", website Finance fixes, Job tab cleanup).

What the logs show, read across 126 transcripts since 12-28:

- Only 6 `AskUserQuestion` results exist in them, all answered. The one live case is Mazer on 2026-12-29: "PR #955 ... How should I deploy?" opened 23:21:42Z with the options "Ship paused" / "Restore old Daily first (Recommended)" / "Hold all deploys", clicked at 23:49:15Z (27 minutes later). He typed nothing; "Ship paused" was an option the session itself had written.
- A card that closes before an answer left no row at all: a closed card, a permission prompt and an idle prompt are invisible in the transcript. So the early close itself could not be reproduced from logs; what is proven is that nothing recorded it and that nothing stopped a session from carrying on with a default.

Root cause that is provable: no receipt for a card, so a lost answer and a slow answer look the same as "no problem", and a session's own option text can be taken for his decision.

## What the hook does (`hooks/card-log.cjs`)

| Event | Effect |
| --- | --- |
| PreToolUse `AskUserQuestion` | logs `open` (question, option labels) in `state/cards.jsonl` and keeps the card in `state/cards/<sid>.json`; adds the reminder that the options are the session's own |
| PostToolUse `AskUserQuestion` | logs `answer` with elapsed time, `source: card`, offered label vs free text; no answer: context tells the session to re-ask in text and park; over 10 minutes: context tells it to record the answer as a card answer and check nothing moved on |
| UserPromptSubmit | a card still open is announced (twice at most), then marked `abandoned` |
| SessionStart | a card an earlier session left open in the same folder is announced to the new one |
| Notification | logs permission and idle prompts (`notify`) so they leave a trace |

CLI: `node ~/.claude/scripts/card-log.mjs show|open|off|on|status`. Kill switches: env `CARD_LOG=off`, file `state/cards/_off`. The hook fails open on any error.

## What it cannot prove

- Why a card closed early. The log shows an unanswered close or an abandoned card; it cannot show what was on the screen.
- That he saw it. Telling him a card is waiting is `docs/SESSION_POST.md`'s job (the `need` and quiet events).
- Hooks reach cli sessions that hot-reload; sdk-cli sessions and `/clear` do not reload them.

## Where it lives

The installed side (`~/.claude`) is the source of truth. `integrations/claude-card-log/` is a byte-identical copy checked against `MANIFEST.json` by `node scripts/card-log-parity.mjs` (shared core `scripts/claude-vendor-parity.mjs`).

| Command | Use |
| --- | --- |
| `node scripts/card-log-parity.mjs` | vendored files against the manifest (CI runs it through `test/scripts/card-log-parity.test.mjs`) |
| `node scripts/card-log-parity.mjs --installed [<home>]` | installed files against the manifest; SKIP when nothing is installed |
| `node scripts/card-log-parity.mjs --write --from [<home>]` | after the installed side changed on purpose: copy in, rewrite the manifest, commit both |
