---
name: card-log
description: Approval-card receipts. Every AskUserQuestion card is logged when it opens and when it closes; a card that closes with no answer, or is still open when he next speaks, is re-asked in plain text and parked, never defaulted. Use when asking Zac with a card, when a card result is empty or odd, or when checking whether his answer arrived.
---

# card-log: a card is a question, not an answer

**Rule (Zac 2026-12-30, finding 1: "approval cards close before Fawxzzy answers, so his words never arrive").**
1. The options on a card are yours. A clicked option is a *card answer*, never his typed words (`zac-words`: record it with `zac-words.mjs cite --quote "<label>" --where card:<sid>`).
2. A card that comes back with no answer, or is still open when he types something else, is NOT a decision. Re-ask the exact question in plain text and park the item: `open-work.mjs park <id> --need "answer: <question>"`. Never pick the "(Recommended)" option for him.
3. Cards stay the way to ask the still-ask set (skill `approval`); this adds receipts and a no-default rule, it does not replace them.

## What the hook does (`hooks/card-log.cjs`, test `scripts/tests/card-log.test.mjs`)
| Event | Effect |
| --- | --- |
| PreToolUse AskUserQuestion | logs `open` (question, option labels) in `state/cards.jsonl`, keeps the card in `state/cards/<sid>.json`, adds the reminder above |
| PostToolUse AskUserQuestion | logs `answer` with elapsed time, `source: card`, free text vs offered label; no answer -> context says re-ask + park; over 10 min -> context says cite it as a card answer and check nothing moved on |
| UserPromptSubmit | a card still open is announced (twice at most), then marked `abandoned` |
| SessionStart | a card an earlier session left open in the same folder is announced |
| Notification | logs permission/idle prompts (`notify`) so they leave a trace |

## Commands
`node ~/.claude/scripts/card-log.mjs show [--days 7] [--sid p]` | `open` | `off` | `on` | `status`. Kill switches: env `CARD_LOG=off`, file `state/cards/_off`. Fails open.

## What it cannot prove
- Why a card closed early: before this hook there was no row for it (126 transcripts held 6 cards, all answered; permission prompts leave no row at all). The log now shows an unanswered close; it cannot show what the screen did.
- Hooks reach cli sessions that hot-reload; sdk-cli sessions and `/clear` do not reload them.
- Delivery of a push that tells him a card is waiting is the `session-post` skill's job, not this one's.
