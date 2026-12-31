# New app setup 26: A relative-path edit landed in another lane's worktree

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
A relative .NET path in a `CLAUDE.md` edit landed in the finance-db worktree and had to be reverted with `git checkout`. Added by the Playbook lane.

## WHY (the first wrong assumption)
First wrong assumption: the working directory of an edit is the lane's. Agent cwd resets between calls.

## Rule
Briefs and edits use absolute paths; an edit never targets another lane's worktree.

## Gate
G26 (checklist item). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance session closeout notes.

## Recurrence 2026-12-31 (Finance review-fixes lane)
Same class in PowerShell: a combined command ran `cd <worktree>; [IO.File]::WriteAllText('relative\path', ...)`. `cd` (Set-Location) changes the PowerShell location, but .NET `[IO.File]` resolves relative paths against the process current directory, which `cd` does not change, so the relative path resolved against the wrong folder.
- Rule added: every .NET file call (`[IO.File]`, `[IO.Directory]`) gets an absolute path; never rely on `cd` earlier in the same command.
- Check: a brief that has workers write files from PowerShell names this trap next to the absolute-path rule (G26).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
