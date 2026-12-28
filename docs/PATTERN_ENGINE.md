# Pattern engine (work events)

One small engine that finds recurring failure classes in a work log and judges whether a change made for a class worked. It replaces, over time, the legacy pattern, learning and promotion surfaces.

## Input: `work-event.v1`

An append-only JSONL file (default `.playbook/work-events.jsonl`), one fact per line. Schema: `packages/contracts/src/work-event.schema.json`.

| Field | Meaning |
|---|---|
| `schema` | `work-event.v1` |
| `ts` | ISO date or date-time of the fact |
| `repo` | short repo id (`mazer`, `fitness`, `web`, `playbook`, ...) |
| `source` | producer (`pr-gate`, `ci`, `review`, `closeout`, `ledger`, ...) |
| `kind` | what happened (`verify-fail`, `ci-first-red`, `review-finding`, ...) |
| `key` | the failure class; the clustering key |
| `detail` | short text, may be empty |
| `ref` | where to look (`repo#n`, commit, run id, file), may be empty |

Readers are tolerant: a line that is not JSON or misses a field is skipped and counted, extra fields are ignored, Windows paths and CRLF are fine. Meta kinds are never clustered: `change-admitted` (a change made for `key`), `loop-result`, `pr-opened`, `pr-merged` (these only name PRs for the per-PR rate).

## Command

`playbook patterns [--events <file>] [--days 60] [--repo <id>] [--now <iso>] [--limit 10] [--judge] [--json [--out <file>]]`

- Clusters in-window events by `key`, ranked by distinct `source`s, then count. Each pattern has count, sources, repos, first/last seen, example refs and a per-PR rate (events / PRs named by any event in the window).
- `--judge` judges every `change-admitted` row: baseline = 30 days before it, after = 14 days after it. If the per-PR rate dropped by 30% or more the verdict is `renew`, otherwise `expire` (reason `not-dropped`; too-early or no-data reasons when a window is empty or still open).
- Deterministic: `now` defaults to the latest event, not the clock, so the same file always gives the same report.
- Engine (pure, no IO): `packages/engine/src/patterns/workEvents.ts` (`parseWorkEvents`, `clusterWorkEvents`, `judgeLoop`, `buildWorkPatternsReport`). The legacy `patterns <subcommand>` forms are unchanged; `patterns --help` still lists them.

## Feedback and measurement

The loop: a pattern is seen across sources, a change is admitted (logged as `change-admitted` with the class `key`), and 14 days later `--judge` says renew or expire from the measured rate. No verify rule reads this; it is a report.

Known limit (real-log run 2026-12-28): when the log has no `pr-merged` rows the per-PR denominator is only the PRs some failure event names, so a short after-window is thin and text sources (ledgers, notes) can inflate counts. Writers should emit `pr-merged` rows.

## Hook point for agent briefs

`topPatternsForBrief(report, 3)` returns one-line strings for the top patterns, for the agent-entry brief to include. It is exported but not wired until that lane merges.

## What is cut next

The legacy `patterns` subcommands and the learning, memory, improvement, compaction, promotion, knowledge and pattern-card surfaces, once this engine covers their use.
