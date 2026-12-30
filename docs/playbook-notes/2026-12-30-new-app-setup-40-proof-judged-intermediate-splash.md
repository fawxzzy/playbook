# New app setup 40: the live launch proof judged an intermediate splash, not the sign-in page

Source: Finance icon v2 go-live, 2026-12-30. Part of the new-app-setup set (40 lessons, gates G01 to G40; lessons 29 to 40 were added after the first 28).

## WHAT happened
`scripts/standalone-proof.mjs --live` in fawxzzy-finance failed 1 of 10 checks on a correct launch ("the sign-in page is the login page for Finance (app=finance)"). The proof stopped at the first `load` on account.fawxzzy.com, which is `/oauth/authorize`: a neutral splash (it showed a Mazer logo for the Finance client) that the portal replaces about a second later with `/login?app=finance&returnTo=%2Foauth%2Fauthorize`. A longer settled capture showed the right Finance sign-in page.

## WHY (the first wrong assumption)
First wrong assumption: "reached the account host" equals "reached the page the rule promises". The local fake account server answers `/login` directly, so the local 44/44 run could never show the intermediate hop.

## Rule
A launch proof waits, bounded (20 s, never fatal), for the exact URL the rule promises (`/login?app=<id>` on the account host) before it judges the page. A fake that skips a hop of the real flow is listed as a blind spot, and the live run is the check for that hop.

## Gate
G40 (checklist item recorded by hand in bundle.checklist). Extends G13. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- fawxzzy-finance PR 24 (squash b4268de): `settle()` also waits for `pathname === '/login'`; live proof 10/10, local proof 9 launches pass, typecheck, privacy:check, Playbook verify and pr-gate pass.
- Same-class sweep: the portal's transient authorize splash shows the Mazer logo for the Finance client (FawxzzyWeb, Website session's repo); listed as a follow-up, not changed here.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
