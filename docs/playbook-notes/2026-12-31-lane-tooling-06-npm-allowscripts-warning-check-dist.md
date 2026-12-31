# Lane tooling 06: An npm warning about install scripts was taken as a broken kit install

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
Installing the kit from git printed npm's warning that install scripts are not covered by `allowScripts` for the kit's `prepare` step. The lane could not tell from the warning whether the kit's `dist` was built and current.

## WHY (the first wrong assumption)
First wrong assumption: the warning says whether the package works. It only says a lifecycle script was not approved by the allowlist; the package content is the evidence.

## Rule
After installing a git-pinned kit, verify the content, not the warning: the expected files exist under `node_modules/@fawxzzy/app-kit/dist`, and the export or token the lane changed is present there (grep it).

## Gate
LT06 (check): a lane that re-pins or reinstalls the kit records the `dist` file check and the grep hit for the changed export in its report. A warning with a correct `dist` is a note, not a failure; a missing or stale `dist` is a failure.

## Evidence
- Finance review-fixes lane, kit install, reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
