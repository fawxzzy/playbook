# Lane tooling 04: robocopy exit code 1 was read as a failure

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
`wt-new.mjs` seeds `node_modules` with `robocopy /MIR`. A lane saw robocopy exit code 1 and treated the worktree setup as failed.

## WHY (the first wrong assumption)
First wrong assumption: a non-zero exit code means failure. robocopy uses a bit field: 0 means nothing copied, 1 means files were copied, and values 0 to 7 are all success; 8 and above is a failure.

## Rule
The verdict of a worktree setup is the `ok` field (and per-step codes) of `wt-new.mjs --json`, not robocopy's raw exit code. When robocopy runs by hand, exit 0 to 7 is success.

## Gate
LT04 (check): `wt-new.mjs` already treats robocopy exit below 8 as success (its header: "exit <8 ok"). A lane reports `ok: true/false` from the wt-new JSON; it never reruns `npm ci` because robocopy returned 1.

## Evidence
- `~/.claude/scripts/wt-new.mjs` (robocopy step, exit below 8 is ok).
- Finance review-fixes lane, reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
