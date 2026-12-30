---
name: zac-words
description: Quote Zac's exact typed words, and where he typed them, before any report, ledger line, open-work item, handoff, spec or PR says he said, picked, chose or approved something. A clicked card option is not his words. Gate hook refuses unproven claims.
---

# zac-words: no quote, no claim

**Rule (Zac 2026-12-30).** Any pick a session claims for Zac must quote his exact typed words and say where he said them (session id and line). If you cannot, write what YOU decided ("coordinator chose X"), never his name. Make the receipt: `node ~/.claude/scripts/zac-words.mjs cite --quote "<his words>" --where <sid>:L<line>`, then paste the line it prints.

**Why.** Two real wrong relays on 2026-12-29:
- "Ship paused" was a coordinator-invented card option (Mazer 705c8d34, line 281). The handoff recorded "Zac answered 'Ship paused'" and an open-work item read "Zac 12-29 pm: ...". He typed nothing; a card was clicked and the options were the session's own.
- #960: the coordinator shipped a receipt trigger that moved the streak on level finishes and saved a paraphrase as the spec ("Spec (verbatim)"). His words (8d573ac8 line 206) were "The streak counts logins only, nothing to do with finishing a maze."

**Typed words** = a user row he typed (incl. a prompt queued mid-turn: a `queue-operation` enqueue row, or an `attachment` row with `attachment.type: queued_command` and `origin.kind: human`, which is how a message typed from the phone while a turn runs arrives; indexed since 2026-12-30, test `replay af499681:L1553`). Not typed words: tool results, hook or system injections, task notices, subagent hand-backs (`origin.kind: peer`) and `origin.kind: task-notification` rows, auto-rotate resume prompts, meta rows, and clicked AskUserQuestion answers.

## Commands (`node ~/.claude/scripts/zac-words.mjs ...`)
- `find "<a few of his words>" [--sid id] [--any]` list his typed messages containing them, each with its `where` (`<sid8>:L<line>`).
- `last [-n 3]` his newest typed messages.
- `cite --quote "<exact words>" --where <sid>[:L<line>]` verifies, then prints the receipt line: `Zac typed: "<his words>" (<sid8>:L<line> <ts>)`. Paste it into the record. Refuses a paraphrase (exit 1).
- `cite --quote "<card label>" --where card:<sid>:L<line>` prints `Card answer (not his typed words): "..." (card:...)`. The only honest way to record a clicked card.
- `check "<text>"` would the gate let this text through? `off` / `on` / `status` kill switch (file `state/zac-words/_off`, env `ZAC_WORDS_GATE=deny|warn|off`).
- `spec-brief.mjs save <lane> --text "<words>" --where <sid>[:L<line>]` writes `state/specs/<lane>.md` only after every line is verified, sealed with a receipt header; `--unverified "<30+ chars>"` marks the file UNVERIFIED-SPEC, which `spec-brief.mjs check` fails. `spec-brief.mjs check <brief> --require-receipt` also fails a legacy unreceipted source. The dispatch hook `hooks/spec-brief-gate.cjs` adds a NOTE (never a block, every mode but off; added 2026-12-30) when a passing brief cites an unreceipted source, naming the `find` + `save --where` fix; the hard version (`--require-receipt` in the gate, legacy files grandfathered by mtime) is a ledgered follow-up. Test `scripts/tests/spec-brief.test.mjs` (the NOTE test fails on a mirror without the patch).

## Enforcement
- `hooks/zac-words-gate.cjs` (PreToolUse on Bash, PowerShell, Write, Edit). Bash/PowerShell: a writer command (`open-work.mjs add|park|begin`, `spec-brief.mjs save`, `ledger.mjs <write>`, `board-sync.mjs event`, `decisions.mjs`, `phone-checks.mjs add`, `work-events.mjs add`) whose text claims a Zac statement without a verified inline receipt is DENIED. Write|Edit on handoff, ledger, memory and spec paths: WARN only. Every decision is logged in `state/zac-claims.jsonl`.
- Claim detector: `Zac|Fawxzzy` near said/told/asked/picked/chose/selected/answered/decided/approved/confirmed/declined/wants/..., `Zac's pick|choice|answer|decision`, `per Zac`, `Zac 12-29 pm:`, `Zac: "..."`.
- Briefs: `agents/lane-worker.md`, `agents/reviewer.md`, `skills/project-batch/SKILL.md` carry the rule.

## Traps
- A card answer cannot be cited as typed words; `cite` says so and names the card `where`. Say "card answer" in the record, and say the options were the session's own.
- A where of just `<sid>` searches the whole session; give `:L<line>` when the quote is short.
- Not covered yet (follow-ups): PR-body "Spec (verbatim)" blocks, memory files written outside the Write tool, ArtifactData `picks` docs, picks-read.mjs "DEFAULT TAKEN" lines (those are labelled as defaults, not his words).
- Fails open on any hook error; a quote under 3 characters proves nothing and is refused.

Tests: `node --test ~/.claude/scripts/tests/zac-words.test.mjs` (includes replays of both wrong relays against the real transcripts when present).
