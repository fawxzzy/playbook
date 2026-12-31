# Lane tooling 01: A control was called too small without measuring it

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11). The set holds lane and review tooling lessons that apply to any app lane; the new-app-setup set (lessons 01 to 43, gates G01 to G43) stays for standing up a new app.

## WHAT happened
Review finding F3 said some text links and the Add pill were "under 44px". The fix lane measured every one of them with `getBoundingClientRect()` in the emulated phone viewport: each was already 44px tall. F3 was recorded as not reproduced, after a fix lane had been planned for it.

## WHY (the first wrong assumption)
First wrong assumption: a control that looks small in a screenshot is under the tap-target minimum. Padding and line height make the hit box larger than the visible text.

## Rule
A "too small" finding carries a measurement: width and height from `getBoundingClientRect()` of the tappable element in the emulated viewport, compared with 44 x 44 CSS px. No measurement, no finding.

## Gate
LT01 (checklist line for review and fix briefs): every tap-size finding quotes the measured box; a fix lane re-measures before changing anything and records "not reproduced" with the numbers when the box already meets 44px. No checker script yet.

## Evidence
- Finance branch `claude/review-fixes-20261231`, `docs/playbook-notes/2026-12-31-review-fixes.md` (F3: already 44px tall; no change).

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
