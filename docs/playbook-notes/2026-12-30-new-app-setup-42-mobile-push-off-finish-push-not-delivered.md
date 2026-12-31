# New app setup 42: mobile push was off, so the finish push was not delivered

Source: Finance and Playbook sessions, 2026-12-30. Part of the new-app-setup set (43 lessons, gates G01 to G43; lessons 29 to 43 were added after the first 28).

## WHAT happened
The sessions are told to post to the owner's phone when they finish, need him, or go quiet over an hour (`session-post`, see `docs/SESSION_POST.md`). Mobile push was OFF in this Claude Code config: the `PushNotification` tool answered `Push not sent — mobile push is disabled in /config.` (three transcripts, recorded in `docs/SESSION_POST.md`), so the Finance finish note never reached the phone and the only trace was the transcript.

Read back on 2026-12-30 (installed side, read-only checks):
- The config key is `agentPushNotifEnabled` in `~/.claude/settings.json`. The backup taken before the change, `~/.claude/backups/settings.json.pre-push-20261230`, has no such key (the key is absent = off); the live file differs from it by only that key, now `true`.
- The 2026-12-30 handoff for session `e6073de5` records the test push result: `Terminal notification sent. Mobile push requested.` Delivery to the phone is UNCONFIRMED: the tool has no delivery receipt, and the handoff says not to claim delivered until the owner confirms the test message arrived.

## WHY (the first wrong assumption)
First wrong assumption: "the notification tool exists and the session called it, so the owner was told." The setting that decides whether the call reaches a phone lived in the config and nobody read it back. A call that reports "not sent" is not a post, and even a success text is "requested", not "received".

## Rule
Before a session relies on its finish, needs-you and gone-quiet notes reaching the phone:
1. Read `agentPushNotifEnabled` back from `~/.claude/settings.json` (it must be `true`; absent means off).
2. Send ONE test push and record its exact result text.
3. A push that reports not sent, disabled, or an error is a ledger-only fallback (`ledger.mjs add needs "<line>"`, then `session-post.mjs mark --event <event> --via ledger-only`), never "told".
4. A success text means "requested", not "delivered". Reports say "posted", and "he got it" only after the owner confirms.

## Gate
G42 (checklist item recorded by hand in bundle.checklist; the note must state the key read back and the test result, and say whether delivery was confirmed). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

Not duplicated here: the per-turn enforcement already exists. The Stop hook `session-post-gate.cjs` blocks a final reply that holds no successful push, treats a result saying "not sent" or "disabled" as a failure, and records `delivered:false` for a ledger-only mark (`docs/SESSION_POST.md`, skill `session-post`). G42 is the one-time setup check that the channel is switched on and has been tried once; the hook is the per-event check.

## Decision
Only the owner can switch mobile push on in `/config`; this session set `agentPushNotifEnabled` in the settings file with a backup and a read-back. Undo: remove the key (or restore the backup). Delivery stays UNCONFIRMED until the owner says the phone received the test message; `session-post` reports keep saying "posted".

## Evidence
- `~/.claude/settings.json` line `"agentPushNotifEnabled": true`; diff against `backups/settings.json.pre-push-20261230` shows only that key (read 2026-12-30).
- Handoff `2026-12-30-2043-zjhre-turn-on-mobile-push-in-config--e6073de5.md`: test push result `Terminal notification sent. Mobile push requested.`, phone delivery unconfirmed.
- `docs/SESSION_POST.md`: observed `Push not sent — mobile push is disabled in /config.` before the key was set.
- Gate tests: the G42 cases in `~/.claude/scripts/tests/new-app-proof.test.mjs` (a bundle with no G42 record is UNKNOWN, a note without a test result is UNKNOWN, a failed item is FAIL, a filled item passes).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule. Not verified: that a push reached the phone.
