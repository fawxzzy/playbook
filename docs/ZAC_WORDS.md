# Zac's words: no quote, no claim

Standing rule (2026-12-30): any record that says the owner said, picked, chose or approved something must quote his exact typed words and say where he typed them (session id and line). If a session cannot, it writes what it decided ("coordinator chose X"), never his name.

## Why

Two wrong relays on 2026-12-29:

- Mazer asked an approval card "How should I deploy?" with options it had made up ("Ship paused" / "Restore old Daily first" / "Hold all deploys"). The card was clicked 27 minutes later and the handoff recorded "Zac answered 'Ship paused'". He typed nothing; the option text was the session's own.
- #960: the coordinator shipped a change that counted level finishes toward the streak and saved a paraphrase as the spec (`Spec (verbatim)`). His typed words were "The streak counts logins only, nothing to do with finishing a maze." The paraphrase passed `spec-brief.mjs check` because it was a substring of a file the coordinator wrote itself.

Root cause, same for both: a coordinator's wording was stored under the owner's name and nothing compared the record with the transcript.

## The rule

1. **Typed words** are a user row he typed, including a prompt queued while a turn runs. Not typed words: tool results, hook or system injections, task notices, auto-rotate resume prompts, meta rows, and clicked `AskUserQuestion` answers.
2. A claim is `Zac|Fawxzzy` near said, told, asked, picked, chose, selected, answered, decided, approved, confirmed, declined, wants and similar verbs; `Zac's pick|choice|answer|decision|approval|words`; `per Zac`; `Zac 12-29 pm:`; `Zac: "..."`.
3. A claim passes only with an inline receipt that re-reads to the same quote:
   - `Zac typed: "<his words>" (<sid8>:L<line> <ts>Z)`
   - `Card answer (not his typed words): "<label>" (card:<sid8>:L<line> <ts>Z)`
4. A paraphrase is refused. A quote may use `...` between parts; every part must be in the same message.

## Commands

`node ~/.claude/scripts/zac-words.mjs ...`

| Command | Use |
| --- | --- |
| `find "<words>" [--sid id] [--any]` | list his typed messages containing the words, with their `where` |
| `last [-n 3]` | his newest typed messages |
| `cite --quote "<exact words>" --where <sid>[:L<line>]` | verify, then print the receipt line (exit 1 on a paraphrase) |
| `cite --quote "<label>" --where card:<sid>[:L<line>]` | the honest record of a clicked card |
| `check "<text>"` | would the gate let this text through |
| `off` / `on` / `status` | kill switch (`state/zac-words/_off`, env `ZAC_WORDS_GATE=deny\|warn\|off`) |

`spec-brief.mjs save <lane> --text "<words>" --where <sid>[:L<line>]` writes the spec file only after every line is verified and seals it with a `<!-- zac-words: ... body=<sha8> -->` header. `--unverified "<30+ chars>"` saves a file marked `UNVERIFIED-SPEC`, which `spec-brief.mjs check` fails. `check --require-receipt` also fails an old spec source that has no receipt. Editing a sealed file breaks the body hash and `check` fails it.

## What enforces it

| Where | Enforced by | How |
| --- | --- | --- |
| shell | PreToolUse `hooks/zac-words-gate.cjs` (Bash, PowerShell) | a writer command (`open-work.mjs add\|park\|begin`, `spec-brief.mjs save`, `ledger.mjs <write>`, `board-sync.mjs event`, `decisions.mjs`, `phone-checks.mjs add`, `work-events.mjs add`) whose text claims a statement without a verified receipt is denied |
| files | the same hook (Write, Edit) | handoff, ledger, decisions, memory and spec paths: a warning only, logged |
| briefs | `agents/lane-worker.md`, `agents/reviewer.md`, `skills/project-batch/SKILL.md` | carry the rule and the `cite` command |

Writers are matched only where they are invoked, outside heredoc bodies, quoted strings and echo or commit messages. Every decision is logged in `state/zac-claims.jsonl`; the hook fails open on any error.

## What it can and cannot prove

- It proves the quote exists in a typed row of the named session at the named line. It does not prove the claim built on the quote is a fair reading of it.
- Not covered yet: PR-body spec blocks, memory files written by other means than the Write tool, ArtifactData `picks` docs, the handoff `Decisions:` lines. A card answer cannot be typed words; the record must say "card answer" and that the options were the session's own.
- The two replays (`Ship paused`, `logins only`) run against the real 2026-12-29 transcripts in `scripts/tests/zac-words.test.mjs` when those transcripts exist on the machine; synthetic fixtures cover the same cases everywhere else.

## Where it lives

The installed side (`~/.claude`) is the source of truth. `integrations/claude-zac-words/` is a byte-identical copy checked against `MANIFEST.json` by `node scripts/zac-words-parity.mjs`. `scripts/spec-brief.mjs` and its lib are vendored here because this rule changed them; the rest of the spec-brief package is not vendored yet.

## Parity

| Command | Use |
| --- | --- |
| `node scripts/zac-words-parity.mjs` | vendored files against the manifest (CI runs it through `test/scripts/zac-words-parity.test.mjs`) |
| `node scripts/zac-words-parity.mjs --installed [<home>]` | installed files against the manifest; SKIP when nothing is installed |
| `node scripts/zac-words-parity.mjs --write --from [<home>]` | after the installed side changed on purpose: copy in, rewrite the manifest, commit both |

`scripts/claude-vendor-parity.mjs` is the shared core; this wrapper only lists the files. Tests: `test/scripts/zac-words-parity.test.mjs` (manifest, drift, both replays and the gate run against the vendored copy laid out as an install) and the install-side `scripts/tests/zac-words.test.mjs` and `scripts/tests/spec-brief.test.mjs`, which need the real `~/.claude` layout.
