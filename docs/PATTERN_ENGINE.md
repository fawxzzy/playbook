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
| `n` | optional weight (> 1); a reading row carries its count here; absent = 1 |

Readers are tolerant: a line that is not JSON or misses a field is skipped and counted, extra fields are ignored, Windows paths and CRLF are fine. Bookkeeping rows are never clustered and never a judge hit (the same set as the Claude lib's `isInfo`): kinds `change-admitted` (a change made for `key`), `loop-result`, `pr-merged` (the judge's merged-PR denominator), `review-verdict` (a reviewer's PASS/HOLD line), `emulation-run` (one harness run), `ci-checked`, `baseline`; rows from source `review-finding` whose `ref` ends `:0` (the verdict by the reviewer's ref rule, whatever their kind); and any key starting with `loop:`. Every other kind, `pr-opened` included, is an occurrence.

Readings: rows from source `session-signal` are periodic readings that cover the `in Nd` days named in their detail (default 7) before their `ts`. Overlapping readings are dropped (newest first; each older one is kept only if it ends a span, less half a day, before the last kept one), over every repo before any repo filter, so each week counts once.

## Command

`playbook patterns [--events <file>] [--days 60] [--repo <id>] [--now <iso>] [--limit 10] [--judge [--judge-sources a,b]] [--json [--out <file>]]`

- Clusters in-window events by `key`, ranked by distinct `source`s, then weighted count (sum of `n`). Each pattern has count, rows, sources, repos, first/last seen, example refs and a per-PR rate (events / PRs named by any event in the window).
- `--judge` judges every `change-admitted` row (its `key` is the class, its `repo` the scope; `global` = every repo): baseline = 30 days before it, after = 14 days after it, rate = hits per merged PR (`pr-merged` rows). Reading hits are divided by the PRs merged inside the days the kept readings cover. In order: `pending`/`window-open` while the after-window is open; `expire`/`too-few-prs` under 8 merged PRs on either side; `expire`/`too-few-covered-prs` for a reading class under 8 PRs inside the covered days; `expire`/`no-baseline` with no baseline hits; `renew`/`dropped` when the rate fell 30% or more; otherwise `expire`/`not-dropped`. `--judge-sources a,b` counts only rows from those sources as hits (the Claude side passes its occurrence sources).
- Deterministic: `now` defaults to the latest event, not the clock, so the same file always gives the same report.
- Engine (pure, no IO): `packages/engine/src/patterns/workEvents.ts` (`parseWorkEvents`, `clusterWorkEvents`, `judgeLoop`, `buildWorkPatternsReport`). The legacy `patterns <subcommand>` forms are unchanged; `patterns --help` still lists them.

## One engine: parity with the Claude side

The Claude-side `work-events-lib.cjs` (writer of the machine-local log) and this engine must give identical clusters and judgements. Shared fixture: `packages/engine/test/fixtures/work-events-parity/` (`events.jsonl` rows built by the lib's own mappers, `pr-records.json` in the lib's merged-PR shape, `cases.json`, and `expected.json` written by the lib).

- CI: `packages/engine/src/patterns/workEventsParity.test.ts` holds the engine to `expected.json` (merged PRs read as `pr-merged` rows).
- Locally: `node scripts/work-events-parity.mjs` holds the lib to `expected.json` (SKIP when the lib is absent, e.g. in CI); `--write` regenerates it after an intended change, then the engine test must pass again.
- The fixture carries a row of every bookkeeping class (`pr-merged`, `review-verdict`, `emulation-run`, an old-style `review-finding` verdict with ref `:0` on a judged class, `ci-checked`, `baseline`, `loop-result`), a non-verdict ref `:10`, and a `pr-opened` row, so a narrower or wider bookkeeping list in either side fails parity.
- Not covered: the one-line brief text (`briefLine` vs `topPatternsForBrief`), and `change-admitted` rows. The engine treats them as bookkeeping because they are the admissions it judges (clustering them would count the admission as a hit of its own class); the lib, which keeps admissions elsewhere, would cluster them. The parity test therefore appends them only to the engine log. Until the lib lists `change-admitted` as info, no writer may put those rows in the log the lib clusters.

## Feedback and measurement

The loop: a pattern is seen across sources, a change is admitted (logged as `change-admitted` with the class `key`), and 14 days later `--judge` says renew or expire from the measured rate. No verify rule reads this; it is a report.

Known limit: the judge counts only `pr-merged` rows as PRs, so a log without them judges every change `too-few-prs`. Writers should emit `pr-merged` rows (PLAYBOOK_SPEC build step 7). The pattern list's `perPr` still divides by PRs named by any event in the window.

## Hook point for agent briefs

`topPatternsForBrief(report, 3)` returns one-line strings for the top patterns, for the agent-entry brief to include. It is exported but not wired until that lane merges.

## What is cut next

The legacy `patterns` subcommands and the learning, memory, improvement, compaction, promotion, knowledge and pattern-card surfaces, once this engine covers their use.
