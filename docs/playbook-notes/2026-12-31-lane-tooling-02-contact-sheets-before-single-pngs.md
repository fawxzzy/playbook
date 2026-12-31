# Lane tooling 02: Reading every capture one by one overflowed context

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
The dark and light re-capture produced about 110 PNGs. Opening each one with the Read tool overflowed the agent's context before the review was done.

## WHY (the first wrong assumption)
First wrong assumption: "read every PNG" (G32) means one Read per file. Each image costs context; 100+ images do not fit in one agent.

## Rule
Read captures in two passes: first a contact sheet (a grid of thumbnails per screen set, labelled with screen and theme), then open full size only the suspects the sheet shows. Every PNG is still looked at, through the sheet.

## Gate
LT02 (checklist line for capture and review briefs): a capture set over about 20 images is reviewed from contact sheets first, and the report lists which single PNGs were opened full size and why. Related: new-app-setup lesson 32 (G32, read every PNG). No shared contact-sheet script exists yet (follow-up).

## Evidence
- Finance review-fixes lane hand-back (capture review rotation), reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
