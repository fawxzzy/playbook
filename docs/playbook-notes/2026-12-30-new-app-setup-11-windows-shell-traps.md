# New app setup 11: Windows shell traps hit again during setup

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
A BOM in `offline-proof.mjs` was fixed in Finance PR 20. The same setup also hit the known traps: Python text mode rewriting LF as CRLF, Bash halving doubled backslashes, Bash refusing very long commands, and PowerShell `-Encoding utf8` writing a BOM that breaks JSON.parse.

## WHY (the first wrong assumption)
First wrong assumption: a script that works from one shell works from another on Windows.

## Rule
Briefs for Windows work name the traps: write files with `[IO.File]::WriteAllText` and `UTF8Encoding($false)`, use bytes or the Edit tool for LF files, use forward slashes in Bash, use PowerShell for long commands.

## Gate
G22 (checklist item recorded by hand in bundle.checklist). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Finance PR 20 (offline-proof.mjs BOM).
- Memory notes: python text-mode CRLF, shell backslash halving, bash tool length limit, PowerShell BOM breaks JSON.parse.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
