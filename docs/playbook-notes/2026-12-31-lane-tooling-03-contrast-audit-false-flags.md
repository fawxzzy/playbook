# Lane tooling 03: The contrast audit flagged text on solid buttons and scrims that was fine

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
The automated contrast audit reported failures for text on solid buttons and on scrims. It misread the background behind that text, so the computed ratio did not match what is painted; the flags were sorted out only by checking them against the base build.

## WHY (the first wrong assumption)
First wrong assumption: the audit's background colour is the colour behind the text. On solid button fills and on translucent scrims it is not reliable.

## Rule
A contrast FAIL is checked against the base build (origin/main) before anyone fixes it. A FAIL that is also on base, with a solid button or scrim behind the text, is re-measured against the painted background; if it passes there, it is recorded as an audit false flag, not a finding.

## Gate
LT03 (checklist line for review and fix briefs): every contrast FAIL in a report says "also on base: yes/no" and, for a button or scrim, the measured ratio against the painted background. Real contrast fixes go through the kit tokens (the review-fixes lane fixed light secondary ink and placeholders in the kit).

## Evidence
- Finance branch `claude/review-fixes-20261231`, `docs/playbook-notes/2026-12-31-review-fixes.md` (item 4, contrast fixed in the kit).
- False flags on solid buttons and scrims, reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
