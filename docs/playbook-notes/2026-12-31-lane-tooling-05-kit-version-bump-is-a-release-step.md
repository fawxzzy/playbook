# Lane tooling 05: A kit fix lane could not bump the kit version

Source: Finance review-fixes lane, 2026-12-31. Part of the lane-tooling set (11 lessons, LT01 to LT11).

## WHAT happened
The review fixes changed shared code in `@fawxzzy/app-kit`. The lane planned to bump the kit version and tag it so Finance could pin the new tag. The app-kit project profile freezes that: a version or tag bump is a release decision, not a lane edit, and a lane never tags or publishes.

## WHY (the first wrong assumption)
First wrong assumption: a lane that changes the kit also releases it. Release (version, tag, pin) is a separate step with its own approval.

## Rule
A kit change inside a lane goes under `## Unreleased` in the kit CHANGELOG, with no version bump and no tag. Until the release, the app tests against the kit branch or commit; at the release the kit is tagged and the app re-pins to that tag (G41 requires a tag pin before ship).

## Gate
LT05 (check): the app-kit profile `guards.frozen` entry forbids a version or tag bump from a lane. A kit lane's diff has no `version` change in `package.json`; its report names the Unreleased entry and the re-pin step left for the release.

## Evidence
- `~/.claude/profiles/app-kit.json`, `guards.frozen`.
- Finance review-fixes lane, reported by the coordinator.

## Status
Recorded 2026-12-31. Docs only: adds no blocking Playbook rule.
