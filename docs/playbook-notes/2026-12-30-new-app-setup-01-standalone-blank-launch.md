# New app setup 01: Home-screen standalone launch was blank and never checked

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Zac installed Finance to his iPhone home screen and the app opened to a blank screen. Finance was already called live (build ccc23ca, Finance PRs 19 and 20).

## WHY (the first wrong assumption)
First wrong assumption: if the site loads in a browser tab it loads installed. Finance is local-first and its sign-in lives only in Settings, and iOS gives a home-screen app its own storage, separate from Safari, so a cold standalone launch is a different path from a tab. Nothing in the proof ever launched standalone.

## Rule
Nothing is called live until a WebKit iPhone STANDALONE cold-launch receipt (`standalone-launch-receipt.v1`) shows the app or its sign-in screen (never an empty root), plus build-id readback from the live alias. A real-phone row is still required for "verified on device".

## Gate
G13 (receipt) and G05 (build id readback). Check: `evalReceipt` in `new-app-proof.mjs`. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Zac's iPhone report, 2026-12-30 (his typed words are in the session spec file).
- Live build at the time: ccc23ca (Finance PRs 19 and 20).
- Root cause naming is the F1 lane's job; this lesson records the process gap, not the code cause (INFERRED: start_url/scope/service worker/boot path).

## Status
Fix in flight; the coordinator updates this status after the fixed build is deployed and the check below passes on the live alias.
