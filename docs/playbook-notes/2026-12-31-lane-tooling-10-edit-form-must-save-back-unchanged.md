# Lane tooling 10: An untouched edit form changed the saved schedule

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
A review fix made the bill edit form show the next due date by rolling the stored schedule anchor forward. Saving the form without touching it then wrote the rolled date as the new start, which changed the stored schedule (the keepStart bug). Unit tests passed; only the independent review found it, by comparing occurrences before and after a save.

## WHY (the first wrong assumption)
First wrong assumption: what the form shows is what it should save. A display value derived from a stored record is not an edit.

## Rule
A form built from a saved record saves it back unchanged when the user changes nothing. Verify by comparing the occurrences (or the record) before and after an untouched save, and keep the stored anchor when only another field changed.

## Gate
LT10 (contract test): every edit form has a round-trip test, `expect(save(formFrom(record))).toStrictEqual(record)` for an untouched form, covering stored anchors in the past. Follow-up: a shared round-trip helper in the app-kit test helpers so every app gets it (not built in this lane).

## Evidence
- Finance commit 70b7d1c on `claude/review-fixes-20261231` ("next date shown, never saved as typed": `savedSchedule()` stores an untouched schedule byte for byte and keeps the stored anchor; `src/screens/edit/draft.test.ts`).

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
