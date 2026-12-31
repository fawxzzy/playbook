# Playbook Notes

Rule (2026-12-28): a note records value or a decision only: WHAT changed, WHY (the problem or evidence behind it) and the boundary or decision taken. Do not add maturity-ladder or progress-percentage notes (for example "doctrine pairing now at 100%"), and do not restate a capability's status; the 2026-12-28 value audit found the earlier series of those carried no value information. If you cannot name the problem a change solved, it does not need a note.

## 2026-12-31 - lane-tooling lessons from the Finance review-fixes lane

- WHAT: new lesson set `docs/playbook-notes/2026-12-31-lane-tooling-01..11-*.md` (LT01 to LT11: measure tap sizes, contact sheets before single PNGs, contrast-audit false flags, robocopy exit 1, kit version bump is a release step, npm allowScripts warning, split lanes by kind, no subagent report files, pin the pr-watch head, edit form saves back unchanged, lane workers cannot dispatch the reviewer). Three more failures were the same class as existing lessons and were merged into them as a dated Recurrence section: new-app-setup 12 (reviewer brief without spec + receipt, `spec-brief.mjs --require-receipt`), 26 (PowerShell `cd` does not move the .NET current directory) and 33 (fixed `report.json` name in a reused capture folder).
- WHY: the 14 failures came from a fix lane on an existing app, not from standing up a new app. Adding them to the new-app-setup set would add checklist items (G44+) to every new-app proof bundle that do not apply there; a separate set keeps that proof narrow.
- Decision: docs only. No blocking rule and no checker script; each lesson names its checklist line or the existing check (wt-new JSON `ok`, pr-watch pin source, app-kit `guards.frozen`, `spec-brief.mjs --require-receipt`). Follow-ups: a shared contact-sheet script (LT02) and an app-kit round-trip test helper (LT10).

## 2026-12-30 - the test harness never reaches players, and a new player lands on Home

- WHAT: `integrations/claude-harness-leak-gate/` (gate script, skill, install-side test, four fixture sites, manifest) and `docs/HARNESS_LEAK_GATE.md`; lesson `docs/playbook-notes/2026-12-30-test-harness-reached-players-new-player-landed-on-test-level.md`.
- WHY: live Mazer was seen opening into a test level instead of Home. The only CI guard greps 7 fixed marker strings in the bundle and never launches the build, so a harness route that ships by design, a stale storage flag or a renamed hook passes, and nothing asserts the first screen. The cause of the sighting is not established; the lesson ranks the candidates as unconfirmed.
- Decision: two checks from a per-app config, a static scan of the built dist and a first-launch run in WebKit iPhone emulation with fresh and poisoned storage. UNKNOWN is never a pass. An app whose first screen is not Home declares it in the config with a written reason, so the owner decides it, not the gate. Proven red on three leaking fixtures and green on a clean one; adoption per app is that app's own lane.
- Failure Mode: the static scan cannot see a key built at run time; only the launch run, with the key listed in the config, catches it. Emulation is not a real-device check.

## 2026-12-30 - no quote, no claim: a pick attributed to the owner must carry his typed words

- WHAT: `integrations/claude-zac-words/` (PreToolUse gate, transcript verifier, CLI, skill, tests, manifest) and `docs/ZAC_WORDS.md`; `spec-brief.mjs save` requires `--where` or a marked `--unverified`.
- WHY: two 2026-12-29 relays put words in the owner's mouth. "Ship paused" was a coordinator-invented approval-card option, recorded as his answer; the #960 spec saved a paraphrase ("login-only") as `Spec (verbatim)` while his typed words said logins only and a different change shipped. Nothing compared the record with the transcript.
- Decision: verify against the transcript, not the wording. A claim passes only with an inline receipt that re-reads to the same quote on the same line; a clicked card option can only be recorded as a card answer; hook injections, tool output and task notices never count as typed words. The shell gate denies for the writer commands (open-work, ledger, board-sync, decisions, spec-brief, phone-checks, work-events) and only warns on free-text file writes; it fails open and has kill switches.
- Failure Mode: a regex over free text cannot see a claim in a form it does not list, so coverage is a list (PR bodies, memory files, `picks` docs are follow-ups, not covered). The first live run refused a patch script that merely contained the claim text; writers are now matched only where they are invoked, outside heredoc bodies.

## 2026-12-30 - a session-post mark no longer satisfies a due event it did not name

- WHAT: `postInTurn` in `integrations/claude-session-post/scripts/session-post-lib.cjs` counts only a successful `PushNotification` as the turn's post; a `session-post.mjs mark` call is ignored by the gate because it writes its own state row. Installed (`~/.claude`) and vendored copies re-synced, manifest rewritten, docs counts and state-file fields corrected, the unverified "skips itself at the terminal" claim removed from the block text.
- WHY: the independent review of #120 found that any `mark` that exited 0 marked every due key posted (`via:PushNotification`, `delivered:true`), so `mark --event quiet --via ledger-only` hid a parked need and the delivered flag lied. #120 merged on the held head before the fix was pushed; this is the follow-up.
- Failure Mode: a success signal keyed on the tool call, not on the event it names, closes unrelated obligations. Regression test `a mark for ONE event never satisfies another due event` (2 of 19 tests fail with the guard removed).

## 2026-12-30 - an approval card must leave a trace, and no answer is not a yes

- WHAT: `integrations/claude-card-log/` (hook, CLI, skill, tests, manifest) and `docs/CARD_LOG.md`; the `approval` skill gains the no-answer rule.
- WHY: finding 1 of the 2026-12-30 review said approval cards closed before the owner answered so his words never arrived. Across 126 transcripts only 6 card results exist, all answered; the one live case (Mazer 2026-12-29, opened 23:21:42Z, clicked 23:49:15Z) was answered with an option the session had written itself. A closed or lost card, a permission prompt and an idle prompt leave no row at all, so nothing could show a lost answer or stop a session from carrying on with a default.
- Decision: log every card at both ends in `state/cards.jsonl`; treat no answer as not-a-decision (re-ask in text, park the item); announce a card still open when he next types, then abandon it; record a click as a card answer. The early close itself is not reproducible from the logs and is reported as unproven, not as fixed.
- Failure Mode: a hook can only log what the harness hands it, so a card that never reaches PostToolUse (session killed, harness crash) is seen only as a stale open card on the next prompt or session start in the same folder; sdk-cli sessions and `/clear` do not reload settings hooks.

## 2026-12-30 - a dead helper resumes where it stopped

- WHAT: `integrations/claude-helper-checkpoint/` (hook, CLI, skill, install-side tests, manifest) and `docs/HELPER_CHECKPOINT.md`; checkpoint lines in the lane-worker, reviewer and project-batch briefs.
- WHY: finding 4 of the 2026-12-30 review: helpers died or ran out of context with their progress only in their own context, so the parent redid the lane or waited (Mazer logo worker, Finance card helper, Mazer server helper 90 minutes without progress).
- Decision: record every helper from its first tool call (files, commands, commits, PRs, notes filed with `helper-checkpoint.mjs note`); name a helper silent for 30 minutes or ended with no report at the parent's next prompt; resume from the record, never from zero.
- Failure Mode: a helper's report can arrive as a `SubagentHandback` tool call, so an empty `last_assistant_message` alone is not 'no report' (found by a live probe; the first version false-alarmed on every helper). The open-work gate still trusts a running helper for 90 minutes: follow-up is to consult the checkpoints there.

## 2026-12-30 - sessions post to the owner on finish, need and an hour of quiet

- WHAT: `integrations/claude-session-post/` (Stop gate, lib, CLI, skill, tests, manifest) and a quiet rule in the open-work wake module; `docs/SESSION_POST.md`. One `PushNotification` line per event: all items done, an item parked for the owner, 60 minutes idle with unfinished work. `scripts/claude-vendor-parity.mjs` is the shared parity core; the open-work and session-post parity scripts are thin wrappers.
- WHY: Finance (live ~11 PM) and Job (finished 4:33 PM) on 2026-12-29 said nothing to the owner until asked. Nothing in the rule set made telling him part of finishing, and the open-work record already knew the three facts (done, parked, idle).
- Decision: enforce the call, not the wording: the Stop hook requires a `PushNotification` tool call in the current turn (or `session-post.mjs mark`) once per event key, fails open on any error, and has kill switches. A session without an open-work record is not covered, because the record is the only source of the facts. The quiet prompt lives in the wake module (it owns idle time) as the one copy of the rule; the lib shares only the number and a test fails if the two differ. The quiet clock runs from the owner's last real prompt or the last post, never from the end of a turn: the first version reset it at every turn end, so the wake module's own work turns kept it from ever reaching an hour (found in review, now an engine test). A push counts only when its tool result is not a failure; no transcript = allow.
- Failure Mode: a gate that checks reply text invites a status line that reads like a post; a push that is only suggested is skipped under pressure. The tool has no delivery receipt and skips itself at the terminal, so "posted" means the call was made and did not report failure, never that he was notified. Observed 2026-12-30: the tool returns "Push not sent: mobile push is disabled in /config." on this machine, so until the owner enables mobile push in /config the gate can only force a ledger fallback (`--via ledger-only`, logged as undelivered). A failed push after the first block earns exactly one retry block (never a third inside 6 h), every post row carries `delivered:true|false`, and the quiet prompt tells the session to use the ledger line plus `--via ledger-only` when the push did not go out (review 2026-12-30 P2-1, P2-2). The quiet clock deliberately ignores real progress: the owner asked to be told when a session goes quiet, so work without a word to him still counts as quiet (P2-4). A record's project tag comes from the working directory, so a mis-tagged record produces a mis-tagged line.

## 2026-12-30 - join skips the generated verify workflow when CI already runs verify

- WHAT: `playbook join --write` reports `skipped` instead of writing `.github/workflows/playbook-verify.yml` when another workflow in `.github/workflows/` already runs Playbook verify (detector `packages/engine/src/agentEntry/workflowVerify.ts`; action carries `covers: { file, job, step }`). The generated job id is now `playbook-verify` (name `Playbook verify`). `docs/AGENT_ENTRY.md` also records that the committed block stays free of live patterns.
- WHY: Mazer #961, Web #279 and Fitness #341 each had to delete the generated workflow by hand on 2026-12-29 because their own CI already ran verify (fitness job `playbook-clean-environment`, Web job `playbook-verify` with a separate required job `verify`, mazer `verify.yml`). A second verify job costs CI minutes and a generated job named `verify` can be mistaken for a repo's required check of that name.
- Decision: detection reads the workflow's parsed `run:` commands (never comments, names or env values) from a small built-in YAML subset reader, with no new dependency; a workflow it cannot parse counts as not found (one extra workflow). A verify that cannot gate (literal-false job or step `if:`, `continue-on-error: true`, an `||` fallback other than `exit <non-zero>`, `false` or a `{ ...; exit 1; }` group, `verify && x` with commands after it, `set +e`, a pipe without pipefail, a subshell, a non-bash/sh step shell, a negated `! playbook verify`, a backgrounded `playbook verify &`, a `--help` / `-h` line, a here-document body) does not count either; an `&` inside a redirection (`2>&1`, `&>file`) is not a background job. The opposite direction is a documented limit, not a guarantee: a verify that never gates for a reason the detector cannot see still counts and join skips the file (`docs/commands/join.md` "Limits"). `join --check` keeps gating only the config entry and the block (it does not start requiring a verify workflow). Path and branch filters are not inspected. Not changed: `init` still writes its own `playbook-verify.yml` template (separate command, listed as a follow-up); a hand-written Playbook section in `AGENTS.md` without markers still gets the block appended.
- Failure Mode (re-review of #117): an allow-list of swallowing fallbacks (`|| true`, `|| :`, `|| exit 0`) fails open, because every unlisted fallback (`|| echo failed`) is read as gating and join skips the file. The detector now lists what keeps verify gating (an `||` operand that ends the step failing) and treats everything else as cannot-gate; each guard has a test that turns red when the guard is removed.

## 2026-12-29 - Emulation receipt findings name the command to run

- WHAT: the `receipt-*` findings of `requireEmulationHarness` whose remedy is "run the playthrough again" now end on the exact command from the repo's manifest (`playthrough.command`, else `node <playthrough.script>`) and say when to run it: in this checkout, after the last commit under `uiPaths`, before verify. New optional manifest field `playthrough.command`. Code: `packages/engine/src/verify/emulationRunHint.ts`; the rule passes its parsed manifest to `checkEmulationReceipt`.
- WHY: 16 first-verify failures in 2026-12-29 and 2026-12-30 (Mazer, Fitness and Web, including lanes that touched no UI) because the receipt is gitignored and per workspace, and the finding said "re-run the playthrough" without saying how or when. The rule only speaks at verify time, so the finding itself must carry the answer.
- Boundary: only Fix text changed (codes, ids, messages, ordering and pass/fail identical). The command is printed only when it is one line, has no control characters and is at most 300 characters; Playbook never runs it. Not done: requiring the receipt only when the diff touches `uiPaths` (it would remove first-verify failures on non-UI lanes but weakens "nothing proves the harness ran" for lanes with indirect UI impact).

## 2026-12-29 - Open work: a turn may not end with work left and nothing to wake the session

- WHAT: the anti-stall rule shipped as a vendorable package, `integrations/claude-open-work/` (Stop gate, SessionStart carry-over, record CLI, skill, wake module, tests) with `MANIFEST.json` (sha256 per file), `scripts/open-work-parity.mjs` and `test/scripts/open-work-parity.test.mjs`; rule page `docs/OPEN_WORK.md`. The installed copy under `~/.claude` stays the source of truth; CI holds the vendored copy to the manifest and runs the vendored hooks against replays of three real stalls.
- WHY: on 2026-12-29 the Playbook, Job and Mazer sessions each ended a turn "waiting" with items left and nothing running or scheduled to wake them (Playbook: "all re-pins merged, no action needed" with six items open; Job: asked for approval of a queue that needed none; Mazer: waited on two dead background shells). The reply-text gate passed all three because it judged wording, not what was left.
- Decision: the gate reads the session's own "Done means" record, never the reply text; it allows a stop only for a running helper (30 minutes for a shell, 90 for an agent), a wake within 30 minutes, items parked for the person, or after two blocks (then the wake module resumes the idle session). It fails open on any error and has a kill switch, so it can lose a stop but never break one. Not a verify rule: it lives in a Claude session, not in a repo diff, so nothing in `playbook verify` changes.

## 2026-12-28 - requireCoreReuse: a new variant must reuse the core with config

- WHAT: opt-in verify rule `requireCoreReuse` and the vendorable script `scripts/core-reuse-check.mjs` (config key `coreReuse`; docs in `docs/REFERENCE/verify-rules.md`). Checks only files added or renamed in versus the base: a configured path or identifier pattern, or token similarity (Jaccard, default 0.6) to a declared core file or function, is a finding unless a justification with reason, owner and an unexpired date covers the file.
- WHY: Mazer Daily mode was specified as the same game as Endless with only Daily values changed. The lane added a second generator (`dailyMazeCore`, `dailyMazeToGameMaze`), a second screen and its own board sizing; tiles, edge-to-edge board, build-in and label all differed and it took three corrections. The pattern is a new mode copying core code instead of passing config into it; nothing could see it.
- Decision: the check is diff-based and heuristic on purpose (names plus token overlap), so a justification path exists and expires; the rule and the script share one implementation file (engine copy is byte-identical, drift test). Opt-in, so no consumer changes until it adds `coreReuse`. The Mazer incident is also recorded as a propose-only learning candidate; promotion stays the owner's decision.

## 2026-12-29 - requireCoreReuse follow-ups: fail closed on three silent passes, add a name-blind signal

- WHAT: `coreReuse.enabled` must be an explicit boolean (missing or null is `config-invalid`, not off); an unresolvable base, including a shallow clone with no shared history, fails closed in verify and the script with one message that says to fetch full history or set the base; a second similarity signal on token shape (identifiers, strings and numbers collapsed, 8-token shingles, `similarity.minShapeJaccard` 0.85, at least 80 shingles, code `similar-shape-to-core`).
- WHY: the #113 review showed three ways a second copy of the core still got through: a copy with every identifier renamed (token overlap about 0.27), a gate switched off by a typo, and a CI checkout too shallow to see the diff.
- Decision: no opt-out for the base (a gate that cannot see its diff has nothing to check, so a documented fix hint replaces a bypass); the shape signal is size-gated so small boilerplate cannot trip it, and the 0.85 / 80 defaults were measured on this repo (every high-scoring pair among about 3800 files and functions was a genuine copy). Not fixed here: `migrationsAppendOnly`, `generatedFilesInSync` and `requireTestRegistration` return no failures when no base resolves (documented as no-op without a base); changing that is a repo-wide policy decision.

## 2026-12-30 - requireCoreReuse P3 follow-ups: justification matching, expiry horizon, rename moves

- WHAT: justification matching picks a currently valid entry first, then the most specific glob, then the later expiry, then file order (was: first match in the file, so a broad expired `src/**` hid a valid specific entry); an expiry more than 180 days out (`MAX_JUSTIFICATION_DAYS`) or an impossible calendar date is `justification-invalid` and never suppresses; a pure or near-pure rename (git similarity >= 90%) of a file already in a watched, non-core, non-ignored path is not treated as a new file; the vendored-alone script's inline is-main guard is proved by a junction test.
- WHY: the #113 review left three P3 gaps (probes G, I2, F): a shadowed valid exception, an exception that could outlive its reason forever, and a refactor false positive. Each was reproduced as a failing test first.
- Decision: the horizon is a constant, not a config key (a repo that wants a longer exception renews it; a knob would be the loophole). Rename moves are skipped only when the source was itself a checked place and similarity is >= 90%: renaming a file out of a core, out of an unwatched folder, or rewriting it still counts as new, and the genuine copy (original kept) is an add, so the Mazer Daily replay still flags. Uncommitted `mv` is untracked and stays flagged (git cannot pair it). The inline is-main copy stays: the script is vendored alone and cannot import a sibling; a test now runs it alone through a junction. Sweep: no other dated or first-match suppression list exists in Playbook (`check-doc-links.allowlist.txt` is undated exact keys and reports stale entries; context cache `expiresAt` is a TTL; review `deferUntil` orders a queue).

## 2026-12-28 - One engine: parity with the Claude-side work-events lib

- WHAT: the engine (`packages/engine/src/patterns/workEvents.ts`) adopted the Claude-side lib's method (weights `n`, overlapping-reading dedupe, bookkeeping kinds, merged-PR judge with an 8-PR minimum and covered-day denominators); shared fixture `packages/engine/test/fixtures/work-events-parity/`; CI test `workEventsParity.test.ts`; local Claude-side check `node scripts/work-events-parity.mjs`.
- WHY: PLAYBOOK_SPEC 4.2 "one engine": the Claude side is to call `playbook patterns --json`, and the two implementations disagreed on weights, readings, bookkeeping rows and the judge denominator.
- Decision: where they disagreed the lib won, because its method is the one tuned on the real log (the 2026-12-28 overlapping-reading fix); the engine keeps its extras (`perPr`, `perDay`, examples, tolerant reader). Judge hit sources stay open by default; the Claude side passes its occurrence sources with `--judge-sources`. Not covered by parity: the brief text, and `change-admitted` rows (bookkeeping in the engine because they are the admissions it judges; the lib would cluster them, so the lib should add them to `INFO_KINDS`).
- Review fix (same day): bookkeeping was narrower than the lib's `isInfo`; the engine now also skips `review-verdict`, `emulation-run` and `review-finding` rows whose ref ends `:0`, and clusters `pr-opened` as the lib does. Failure mode: a parity fixture that lacks a row class proves nothing about it; the fixture now carries every bookkeeping kind, and the engine test went red on it before the fix.

## 2026-12-28 - Work-event pattern engine

- WHAT: contract `work-event.v1`, pure engine `packages/engine/src/patterns/workEvents.ts`, and bare `playbook patterns` (no subcommand) clusters a work-event log and, with `--judge`, renews or expires each admitted change from its measured per-PR rate (14d after vs 30d baseline, renew at a 30% drop).
- WHY: nothing measured whether an admitted change reduced its failure class; on the real 60-day log (2,613 events, 89 PRs) all four admitted notes-cause rules came out `expire`.
- Decision: no new top-level command or subcommand (bare `patterns` is the engine until the legacy subcommands are cut); no verify rule reads it; `now` defaults to the latest event so reports are reproducible. Known limit: without `pr-merged` rows the per-PR denominator is thin.

## 2026-12-28 - Join follow-ups: BOM-safe config, repo dogfood, check:all

- WHAT: config readers strip one leading UTF-8 BOM; the repo's own `playbook.config.json` turns on `requireAgentEntry` and `AGENTS.md` carries the generated block; `pnpm check:all` runs every pre-PR gate and reports each.
- WHY: a BOM'd config (PowerShell 5.1 writes one) crashed verify; the repo did not use the rule it shipped; a gate list using `pnpm -r test` skipped `test/scripts/*.test.mjs`.
- Decisions: the repo config is `{ "version": 1 }` plus the rule, not the join template, because the template drops the default `protected-doc.governance` policy rule and would change this repo's verify; the emulation stub and join's CI workflow were not kept (no app harness here, CI already runs verify). The BOM sweep fixed only config readers; the ~200 other `JSON.parse(readFileSync)` sites read Playbook-written artifacts and stay as is.

## 2026-12-28 - Agent entry block and `playbook join`

- WHAT: `playbook join` (dry run by default, `--write`, `--check`) writes `playbook.config.json` with the opt-in `requireAgentEntry` rule, a generated Playbook block between `PLAYBOOK:AGENT_ENTRY` markers in `AGENTS.md`, an emulation manifest stub and a CI workflow that runs verify, from `templates/agent-entry/`. Verify fails with `agent-entry-*` codes when the block is missing or stale.
- WHY: Playbook is meant to be the one entry point any agent reads and calls, but a new repo had no single step to join and no generated agent instructions, so each repo's AGENTS.md drifted by hand (value audit 2026-12-28: smallest thing used from day one, no sprawling command surface).
- Boundary: one command, one rule, one template folder. The block holds no version or timestamp of the CLI (would stale every repo on each release); the emulation stub is written but not enforced; no MCP server was added (the existing read-only wrapper spawns this CLI). Decisions: `docs/AGENT_ENTRY.md`.

## 2026-12-28 - Emulation receipts (requireReceipt)

- WHAT: contract `emulation-receipt.v1`, helper `scripts/emulation-receipt.mjs` (copy into a repo's playthrough; no Playwright dependency in Playbook, no new command) and opt-in `requireReceipt` / `receipt` / `uiPaths` on `requireEmulationHarness`; verify fails with `receipt-*` codes when the receipt is missing, stale, red, misses a device category or WebKit, exceeds the CLS budget, logs console errors or lists a missing or changed screenshot.
- WHY: the manifest rule only proves files exist, not that the harness ran (value audit 2026-12-28, section 5 item 1).
- Boundary: default off per entry; Playbook never runs the harness or the browsers, it reads the receipt and screenshots and runs read-only git. Freshness is appSha == HEAD, or ancestor with no change under `uiPaths`. A green receipt is emulation evidence, not a real-device check. Adoption in Mazer, Fitness and Web is each repo's own PR after a release carries this.

## 2026-12-28 - Pre-push hint for checkouts without deps

- WHAT: `scripts/prepush-release-sync.mjs` (called by `.husky/pre-push`) first checks for root `node_modules` and `packages/cli/dist/main.js`. If either is missing it prints `Dependencies are not installed/built in this checkout: run pnpm install && pnpm -r build, then push again.` and exits 1.
- WHY: In a fresh worktree `pnpm playbook release sync --check` cannot run, and the hook reported it as `Release drift` with a wrong `release sync` fix.
- Boundary: still blocks (fail-closed, nothing skipped); real drift keeps the existing sync/stage behaviour and messages. Test: `scripts/prepush-release-sync.test.mjs`.

## 2026-12-28 - requireEmulationHarness verify rule

- WHAT: opt-in verify rule `requireEmulationHarness` (default `[]`); an entry `{ "manifest": "<repo path>" }` checks a JSON manifest declaring a production-safe test mode, a state jump, a mock server, a device matrix (7 categories) and a scripted playthrough that saves screenshots and checks layout shift and console errors. Standard in `docs/EMULATION_HARNESS.md`, template in `docs/templates/emulation-harness.example.json`.
- WHY: Zac's standing rule 2026-12-28: every app must be fully emulatable by an agent on any device so it can test alone and a person can test easily.
- Boundary: reads the manifest and checks named paths exist inside the repo; never runs the harness; off unless a repo lists an entry. Adding the rule to a consumer config is that repo's own change.

## 2026-12-27 - Windows CI leg

- WHAT: `.github/workflows/ci.yml` gains job `ci-windows` (windows-latest, same composite action and `ci` path, default autocrlf).
- WHY: The CRLF/autocrlf bugs fixed in #99, #101 and #102 only reproduce on Windows.
- Boundary: separate job so the required `ci` check name is unchanged; `ci-windows` is not a required check.


## 2026-12-25 - Ask module-subject routing and explain facts

- WHAT: `ask` answers dependents, dependencies, location and describe questions for a module named in the question; `explain <module>` reports path, dependencies and dependents from the index.
- WHY: The 2026-12-24 review found `ask` ignored the subject module and `explain` returned the same boilerplate for every module.
- Boundary: read-only; unmatched phrasings keep the previous routes and the unsupported-question fallback.

## 2026-10-16 - Governance rule explanation parity

- WHAT: Explain recognizes the existing protected-doc and release-version governance rule IDs already used by verify and rules.
- WHY: An enforced rule should resolve to its specific purpose and remediation instead of an unknown-rule response.
- Boundary: This adds metadata only; verify execution, plugin loading, rule precedence, and command envelopes do not change.
- Remaining PB-V05: The verify/rules/explain plugin registries still need separate loader parity work.

## 2026-10-16 - Analyze engine command boundary

- WHAT: CLI analyze calls engine; core and engine share one pure report and marker policy.
- WHY: Prevent recommendation drift while preserving synchronous core compatibility and each detector surface.
- Rule: Core compatibility must not introduce an engine dependency cycle.
- Pattern: Keep IO and plugin orchestration in engine; preserve output and file effects with captured parity fixtures.
- Failure Mode: Swapping a core analyzer for the filesystem/plugin analyzer silently changes detection and architecture updates.
- Remaining PB-V05: unified verify/rules/explain plugin loader and legacy-adapter retirement.

• Rule: Atlas owns contract semantics; Playbook consumes without copying.
The Atlas KnowledgeCandidate adapter resolves the official `@atlas/contracts` `./validator` export at runtime and never embeds the Atlas schema or validator behavior.

• Rule: KnowledgeCandidate admission never grants doctrine-promotion authority.
Admission may create or reuse one review-candidate record, but canonical doctrine, rules, patterns, failure modes, stories, and promoted memory remain behind their existing explicit review gates.

• Pattern: Candidate-only intake with exact identity/provenance preservation and deterministic correlated receipt.
The external `candidate_id`, ordered provenance references/classifications, proposal destination, and review state remain exact while deterministic record and receipt identities make replay byte-stable and duplicate-free.

• Failure Mode: Candidate-to-Doctrine Collapse.
A consumer silently treats `suggested_destination` or review state as promotion authority, collapsing a proposal into canonical doctrine without an explicit Playbook review action.

• Pattern: Verify-Plan-Apply-Verify
The canonical remediation workflow is `verify -> plan -> apply -> verify`. This keeps detection, intent generation, execution, and post-execution validation explicit for humans, CI, and AI agents.

• Rule: Machine-readable command output is a product contract
JSON output is not incidental formatting. Stable envelopes and task fields are a compatibility commitment for automation and GitHub Action workflows.

• Failure Mode: Command overlap confusion (`fix` vs `apply`)
If docs do not clearly separate `fix` (convenience direct remediation) from `apply` (bounded plan-task execution), users and agents can choose the wrong interface and build brittle automation.

• Pattern: AI-operable repository interface
Playbook commands expose repository structure, health, and architecture so AI agents can reason about a codebase without reading the entire source tree.

• Rule: Release-plan artifacts are necessary but not sufficient for shipped-code diffs
When verify classifies any changed file as shipped internal code, a committed release plan must be mirrored by matching lockstep package version bumps and changelog updates in the same branch.

• Failure Mode: “Mostly docs” diffs can still fail preflight release governance
A branch can look docs/CI-only at a glance while containing one shipped engine/CLI code-path change; if versions/changelog are not mirrored, `verify` fails before tests.

• Pattern: CLI Command Architecture
Commands live under `packages/cli/src/commands` with a central registry at `packages/cli/src/commands/index.ts`, while shared helpers stay under `packages/cli/src/lib`.

Example structure:
```
commands/
  analyze.ts
  doctor.ts
  diagram.ts
  upgrade.ts
lib/
  shared utilities
```

This pattern prevents CLI sprawl and improves command discoverability for contributors and AI agents.

• Principle: Machine-readable developer workflows
Developer workflows should be executable commands rather than only written documentation.

• Insight: Documentation must remain synchronized with implementation for AI-assisted development systems to remain reliable.

- WHAT changed: Removed `cache: pnpm` and `cache-dependency-path: pnpm-lock.yaml` from the `Setup Node.js` step in `.github/actions/playbook-ci/action.yml`.
- WHY it changed: `actions/setup-node` expects a `pnpm` executable to already exist when pnpm caching is enabled, but this workflow intentionally activates deterministic pnpm (`pnpm@10.0.0`) later via Corepack.

- WHAT changed: Replaced `tsup` build steps in `packages/core`, `packages/engine`, and `packages/node` with `pnpm exec tsc -p tsconfig.build.json`, updating each package to emit both ESM JavaScript and declaration files directly into `dist/`.
- WHY it changed: Removing tsup from these packages eliminates Rollup optional native module resolution (`@rollup/rollup-linux-x64-gnu`) from CI build paths while keeping stable `dist/index.js` and `dist/index.d.ts` entry artifacts.

- WHAT changed: Replaced the CLI build pipeline in `packages/cli` from `tsup` to `tsc -p tsconfig.build.json`, removed `packages/cli/tsup.config.ts`, and removed `tsup` from `packages/cli/package.json` devDependencies.
- WHY it changed: CLI bundling was pulling Rollup optional native platform modules into the critical CI path; plain TypeScript compilation emits deterministic `dist/main.js` output without Rollup optional dependency resolution failures.

- WHAT changed: Added a shebang (`#!/usr/bin/env node`) to `packages/cli/src/main.ts` so the compiled `dist/main.js` remains directly executable as the package bin entry.
- WHY it changed: `playbook` still resolves to `dist/main.js` via package `bin`, and the shebang preserves identical CLI execution behavior after moving away from the tsup banner.

- WHAT changed: Updated `.github/actions/playbook-ci/action.yml` to run the CLI smoke invocation via `pnpm -C "$GITHUB_WORKSPACE/packages/cli" run playbook -- --help` instead of `node packages/cli/dist/cli.js --help`.
- WHY it changed: CI was targeting a non-existent `dist/cli.js` file; invoking the package script ensures the published entrypoint (`dist/main.js`/`bin`) is exercised correctly from any configured working directory.

- WHAT changed: Pinned pnpm in CI with Corepack (`corepack enable`, `corepack prepare pnpm@10.0.0 --activate`), forced npm/pnpm registry to `https://registry.npmjs.org/`, and added install-environment diagnostics prior to install.
- WHY it changed: Eliminates pnpm version/registry drift that can suppress optional native dependency installation and now prints deterministic version/registry/config-path diagnostics before `pnpm install`.

- WHAT changed: Removed root-level pnpm Rollup alias overrides that remapped `rollup` and `@rollup/rollup-linux-x64-gnu` to `@rollup/wasm-node`.
- WHY it changed: The alias forced CI to fetch `@rollup/wasm-node` and produced unstable install behavior (`ERR_PNPM_FETCH_403`, missing native Rollup module resolution), so dependencies now resolve through normal platform packages.

- WHAT changed: Added `scripts/assert-install-env.mjs` and wired it to root `preinstall` so installs fail fast when registry or optional dependency settings drift.
- WHY it changed: CI and local installs now emit focused diagnostics (including npm user/global config file paths) before dependency resolution when registry/optional settings would break deterministic installs.

- WHAT changed: Updated `scripts/prepare.mjs` to skip lifecycle builds in CI and avoid full-workspace builds during install hooks.
- WHY it changed: Prevents unexpected `pnpm -r build` execution during lifecycle events while preserving explicit CLI packaging builds via package-level publish scripts.

- WHAT changed: Main CI remains offline-first with canonical end-to-end coverage through `scripts/smoke-test.mjs`; optional `playbook-demo` validation now lives in manual/nightly `.github/workflows/demo-integration.yml` and never blocks merges.
- WHY it changed: Avoids proxy/network clone failures in required CI while retaining a best-effort external integration signal.

- WHAT changed: Added a reusable GitHub composite action at `actions/verify/action.yml` and documented copy/paste workflow usage in `README.md` for `uses: <OWNER>/playbook/actions/verify@v0.1.0`.
- WHY it changed: Enables any repository to run the published Playbook CLI verification in CI without depending on repository-local scripts.

- WHAT changed: Added explicit CI/development governance docs (`docs/CHANGELOG.md`, `README.md`, and `docs/PROJECT_GOVERNANCE.md`).
- WHY it changed: Clarifies CI guarantees, local verification workflow, and notes-on-changes expectations for contributors.

- WHAT changed: Tracked `pnpm-lock.yaml` in git and updated CI lockfile failure messaging in `.github/actions/playbook-ci/action.yml`.
- WHY it changed: Fixes frozen-lockfile drift failures by ensuring the lockfile is committed and gives contributors a clear remediation command.

- WHAT changed: Added deterministic CI workflow (`.github/workflows/ci.yml`), explicit npm registry config (`.npmrc`), and a strict root `verify` script.
- WHY it changed: Keeps installs reproducible in CI and makes pull-request validation fail fast on real build/test/smoke regressions.

- WHAT changed: Implemented deterministic analyze formatters (human/ci/json), wired `pnpm playbook analyze --ci|--json`, and added snapshot tests for formatter stability.
- WHY it changed: Provides high-signal output for developers and CI while preventing accidental formatting contract regressions.

- WHAT changed: Wired `.github/workflows/ci.yml` to run the reusable `./.github/actions/playbook-ci` composite action and aligned demo integration docs to `ZachariahRedfield/playbook/actions/verify@main` with Node 22 + `--ci` inputs.
- WHY it changed: Removes CI/documentation drift and placeholder adoption wiring so governance checks and external usage stay consistent.

- WHAT changed: Removed the standalone `pnpm build` step from `.github/workflows/playbook-diagrams-check.yml` so the workflow runs `pnpm playbook:diagram` (which builds and then runs `node packages/cli/dist/main.js`) before diff validation.
- WHY it changed: Diagrams CI now builds only the Playbook CLI scope needed for diagram generation, avoiding unrelated package build toolchains (including engine/node tsup/rollup paths) that were blocking this workflow.

- WHAT changed: Standardized Playbook npm distribution scope to `@fawxzzy`, replaced Unix-only `sh -c` lifecycle script direction with cross-platform Node-script guidance, and defined GitHub Action distribution as a composite action that runs `pnpm playbook verify --ci`.
- WHY it changed: This keeps onboarding and CI compatible across Windows (PowerShell/CMD) and Unix shells, reflects that unscoped `playbook` is unavailable for `npx`, and lowers adoption friction with a copy/paste CI path that stays product-language/agent/platform-agnostic.

- WHAT changed: Added a centralized CLI command registry (`packages/cli/src/commands/index.ts`) and updated the CLI entrypoint to resolve and run commands through that registry.
- WHY it changed: A single source of truth for command wiring reduces drift between help output and command execution while keeping behavior stable.

- WHAT changed: Added `docs/commands/` with minimal pages for `analyze`, `doctor`, `diagram`, and `upgrade`.
- WHY it changed: Establishes a predictable command-documentation baseline so contributors and AI agents can quickly find usage, flags, and intent.

- WHAT changed: Updated roadmap planning to include near-term CLI/docs cleanup milestones and a future AI Repository Intelligence phase centered on planned `pnpm playbook index` output at `.playbook/repo-index.json`.
- WHY it changed: Keeps foundation-phase delivery focused while documenting the intended machine-readable repository index direction without prematurely implementing it.



## 2026-03-25

### Parking-state note

## Status

Sevenfold Plus is now accepted as a **provisional ontology and design doctrine** for symbolic worldbuilding, narrative framing, gameplay ideation, and engine architecture.

Current canonical topology:
- **0** = substrate / source / pre-form state
- **1–7** = differentiated archetypal domains
- **8** = synthesis / reconciliation / octave return
- **9** = persistence / legacy / consequence / living history

Current constraints:
- **Canon**, **esoteric/reference**, and **dev-mnemonic** layers must remain separate.
- Dev mnemonics are internal scaffolding only and must not appear in player-facing canon.
- 8 should generate reconciled or hybrid outputs, not a generic “bonus realm.”
- 9 should generate persistence, consequence, inheritance, or civilization outputs, not generic transcendence.

Current maturity:
- This ontology is approved for **design guidance and content shaping**.
- This ontology is **not yet a fully enforced contract** for generators, automation, or runtime systems.
- Validation, exemplars, and contract tests are intentionally deferred until the system becomes automation-critical.

Interpretation rule:
Treat Sevenfold Plus as **stable doctrine, provisional enforcement**.

Short docs-summary version:

- Added Sevenfold Plus as stable symbolic doctrine with provisional enforcement status.
- Locked canonical topology: 0 substrate, 1–7 differentiation, 8 synthesis, 9 persistence.
- Preserved strict separation between canon, esoteric/reference, and dev-mnemonic layers.
- Deferred validator, exemplar pack, and generator contract enforcement until automation-critical adoption.

One-line version:

Sevenfold Plus is canonically defined as doctrine, but not yet enforced as a strict generator/runtime contract.

Archive note (2026-11): the Sevenfold Plus files moved to `docs/archive/playbook-sevenfold-plus/` in the docs reorganization; they are unrelated to the CLI and no longer active doctrine for this repo.

## 2026-03-06

- WHAT changed: Reworked the official composite action at `.github/action.yml` to run from checked-out repository source by activating pnpm from `packageManager`, installing with `pnpm install --frozen-lockfile`, building the workspace, and invoking `node packages/cli/dist/main.js` for `verify`, `plan`, and `apply` modes.
- WHY it changed: CI was coupled to `npm install --global @fawxzzy/playbook@latest`, which fails before npm publishing is a deliberate product contract and breaks deterministic automation.
- Rule: Official Playbook GitHub Actions should execute checked-in source until npm publishing is an explicit supported contract.
- Pattern: Prefer repo-local CI execution for deterministic verify/plan/apply workflows during early product hardening.
- Failure Mode: Action workflow assumed npm package availability before release/publish pipeline existed.
- GitHub Action distribution phases: phase 1 = repo-local build/run, phase 2 = optional published-package consumption.

- WHAT changed: Hardened remediation execution by formalizing handler contract semantics (`applied`, `skipped`, `unsupported`, `failed`) and centralizing handler resolution precedence (plugin handlers override built-ins when defined; undefined plugin handlers do not shadow built-ins).
- WHY it changed: Apply is now critical product surface area, so deterministic execution and explicit unsupported/failure signaling reduce ambiguity for CI and AI automation.

## Next Steps

- Merge this PR.
- Tag release `v0.1.2`.
- Push demo repository improvements.
- Add Playbook `verify` GitHub Action later.

## What to Capture in Docs

- Pattern: Developer tool repositories should visibly demonstrate their own capabilities.
- Rule: Automatically generated architecture diagrams should be linked from the README.
- Pattern: CI should regenerate documentation artifacts derived from repository structure.
- Failure Mode: Registry configuration issues may cause npm 403 errors in restricted environments.

- Pattern: Self-Validating Demo
  Playbook maintains a dedicated demo repository that is automatically validated.

- Purpose:
  Ensure the demo repository always demonstrates the correct CLI behavior.

- Validation flow:
  analyze -> verify -> plan -> apply -> verify

- If any step fails, CI fails.

- Pattern: Repository Intelligence Layer
  `.playbook/repo-index.json`

- Rule:
  All architecture visualization and AI integrations must read from the repository index.

- Failure Mode:
  Multiple commands independently analyzing the repo instead of sharing the index.


- Rule: Demo Validation Must Use Local CLI

Demo validation must execute the locally built Playbook CLI
rather than installing the CLI from npm.

Reason:
CI validates the current repository state, not a published version.

Implementation:
pnpm playbook <command>

- Pattern: Index-backed query validation
  For every query subcommand contract, include one known indexed target success, one or more non-indexed deterministic failures, and `--json` validation from the built CLI artifact.

- Pattern: Contract-backed scoring inputs
  Deterministic scoring surfaces should source each material signal from persisted artifacts/contracts over heuristic attribution when possible.

- Failure Mode: False precision from heuristic inputs
  Stable output formatting can hide weak internal attribution. Persist module-scoped verify attribution as first-class contract data to keep risk scores explainable and automation-safe.


• Pattern: Deterministic Workspace Command Execution
Automation, CI, and AI agents should invoke workspace commands using directory targeting rather than pnpm workspace filters.

Use:

```bash
pnpm -C <workspace-path> <command>
```

instead of:

```bash
pnpm --filter <package-name> <command>
```

Reason:
Workspace filters rely on package names that may change or be incorrectly guessed by automation. Directory targeting is stable and deterministic.

- Pattern: Two-tier backlog system
  Keep emerging ideas in `docs/roadmap/IMPROVEMENTS_BACKLOG.md` and move only prioritized, committed capabilities into `docs/PLAYBOOK_PRODUCT_ROADMAP.md`.

- Pattern: Improvement backlog rotation
  Keep the active improvement backlog concise and rotate completed or stale items into timestamped archive files under `docs/archive/`.

- Rule: Playbook analyzes but does not author
  Playbook provides architecture intelligence, diagnostics, and recommendations, but does not automatically author pull requests or rewrite developer intent.

- Lifecycle: Idea → Improvement → Roadmap → Archive
  Product opportunities should progress through explicit lifecycle stages so the roadmap remains focused while historical intelligence is preserved.

- Future feature: `pnpm playbook analyze-pr`
  Add pull-request intelligence that reports affected modules, risk, boundary violations, and missing tests/docs.

- Future feature: `pnpm playbook query impact`
  Add deterministic change blast-radius analysis for a target module.

## Documentation governance patterns

- Pattern: Documentation governance should be executable through Playbook commands rather than enforced only through prose.
- Pattern: `pnpm playbook docs audit` turns documentation architecture into a deterministic repository contract.
- Rule: Playbook repositories should have a single strategic roadmap and a separate improvement backlog.
- Rule: Idea/planning content belongs in approved planning surfaces, not scattered across runtime or workflow docs.
- Pattern: AI working inside the Playbook repo should run docs audit alongside other branch-accurate local CLI validations.
- Failure Mode: Documentation responsibility drift occurs when roadmap, backlog, workflow, and notes content begin overlapping again.
- Failure Mode: Cleanup guidance becomes duplicated when one-off migration docs remain active after governance rules have been formalized.

## Repository memory system doctrine notes

- Pattern: Fast Episodic Store, Slow Doctrine Store
- Pattern: Structural Graph + Memory Graph/Index
- Rule: Promotion Required for Durable Doctrine
- Rule: Replay Is Human-Review-Oriented, Not Autonomous Mutation
- Failure Mode: Memory Hoarding
- Failure Mode: Rebuilding Durable Memory From Current Repo State Only


## Repository memory + control-plane promoted notes

- Pattern: Fast Memory / Slow Doctrine Split
  Keep episodic/session memory and replay candidates fast and revisable, while durable doctrine remains promoted, reviewed, and compact.

- Pattern: Replay -> Consolidation -> Salience
  Memory-system processing should replay deterministic evidence, consolidate candidate insights, and rank salience before any doctrine promotion decision.

- Pattern: Structural Graph + Memory System Separation
  Structural graph artifacts capture repository topology and deterministic relationships; the memory system captures temporal execution evidence and doctrine-candidate lifecycles.

- Rule: Agents sit above the deterministic substrate
  Agent/control-plane behavior must consume deterministic engine artifacts/contracts and cannot bypass verify/plan/apply governance semantics.

- Rule: Replay and memory consolidation are review-oriented
  Replay/consolidation must never silently mutate durable governance doctrine without explicit human-reviewed promotion flow.

- Rule: Memory/query/control-plane phases are future-state roadmap sequencing until promoted into ROADMAP.json with explicit feature IDs and verification contracts.

- Pattern: Outcome learning is policy-improvement input, not autonomous policy mutation
  Outcome records and policy-improvement signals stay advisory until explicitly approved through deterministic governance promotion paths.

- Pattern: Fast memory and slow doctrine serve different trust roles
  Fast episodic memory supports replay and investigation velocity; slow doctrine remains reviewed, compact, and normative.

- Failure Mode: Control-plane-first autonomy
  If autonomy expands before policy, mutation-scope, and evidence gates are enforceable, trust boundaries collapse and fail-open behavior emerges.

- Failure Mode: Memory-system conflation with graph substrate
  If structural graph and temporal memory concerns are merged into one opaque store, retrieval provenance and governance semantics become ambiguous.

## Accepted memory/control-plane doctrine additions

- Pattern: Fast Episodic Store, Slow Doctrine Store
- Pattern: Replay Before Promotion
- Pattern: Structural Graph + Memory Graph/Index
- Pattern: Agents Sit Above Deterministic Substrate
- Pattern: Learn From Reviewed Outcomes, Not Hidden Autonomy
- Rule: Working Memory Is Not Doctrine
- Rule: Retrieval Must Return Provenance
- Rule: Salience Gates Promotion
- Rule: Agents Never Bypass Engine Mutation Controls
- Rule: Approval Gates Guard Real Mutation
- Rule: Outcome Learning Tunes Ranking, Not Mutation Authority
- Failure Mode: Memory Hoarding
- Failure Mode: Candidate Flood From Low-Signal Events
- Failure Mode: Collapsing Repo Graph Into Event Log
- Failure Mode: Control Plane Without Deterministic Substrate
- Failure Mode: Opaque Policy Drift
