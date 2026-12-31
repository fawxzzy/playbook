# Lane tooling 09: pr-watch run from another shell pinned the wrong head

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
`pr-watch.mjs watch` was run from a shell outside the PR's worktree. With no `--head` and no local branch to read, it fell back to the head GitHub reported on the first poll. Right after a push that can still be the previous head, so the watch can judge the wrong commit.

## WHY (the first wrong assumption)
First wrong assumption: the watch always knows the pushed head. It reads it from `--head`, then the local HEAD of `--worktree`/cwd when that is on the PR branch, then `git ls-remote`, and only as a last resort the first poll.

## Rule
Pass the head explicitly: `pr-watch.mjs watch <pr> --repo <r> --head <sha>` (or `--worktree <dir>`). Read the `pinned from <source>` line; "first poll" means stop and rerun with `--head`.

## Gate
LT09 (check): the watch prints its pin source; a CI result is accepted only when the pinned sha equals the pushed head. Related: new-app-setup lesson 16 (false done from a wait).

## Evidence
- `~/.claude/scripts/pr-watch.mjs` header (`--head <sha>`, pin order, "first poll only as a last resort").
- Finance review-fixes lane, reported by the coordinator (the source note said `--sha`; the real flag is `--head`).

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
