# Lane tooling 08: Subagents were briefed to write report files and the write was refused

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
Subagent briefs asked the subagent to save its findings as a report file in the scratchpad. The harness refuses report and summary files written by a subagent, so the Write failed and the subagent had to put the findings in its hand-back instead.

## WHY (the first wrong assumption)
First wrong assumption: a subagent can hand results over as a file. The harness wants findings in the hand-back message; the parent reads that, not a file.

## Rule
Subagent briefs ask for findings in the hand-back message. When a file is needed, the coordinator saves it from the hand-back. Files a subagent writes as input to a tool (a brief for `spec-brief.mjs`, a capture) are fine.

## Gate
LT08 (checklist line for brief templates): no brief tells a subagent to write a report, summary or findings file.

## Evidence
- Finance review-fixes lane subagents, reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
