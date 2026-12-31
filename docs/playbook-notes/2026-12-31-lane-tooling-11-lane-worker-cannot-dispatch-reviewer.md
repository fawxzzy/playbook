# Lane tooling 11: A lane worker was briefed to run the reviewer and could not

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
The plan had the lane worker run the independent reviewer on its head. In this harness a subagent cannot dispatch subagents, so the worker could not run the reviewer; the coordinator had to run it.

## WHY (the first wrong assumption)
First wrong assumption: any agent can start another agent. Only the top-level session can dispatch; a lane worker is already a subagent.

## Rule
Reviewer dispatch is a coordinator step. A lane worker finishes its gates, reports "head ready for review" with the sha, and the coordinator dispatches the reviewer on that head.

## Gate
LT11 (checklist line for lane briefs): no lane brief asks the worker to dispatch the reviewer or any other subagent; the coordinator plan has the review step after each lane's hand-back.

## Evidence
- Finance review-fixes lane, reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
