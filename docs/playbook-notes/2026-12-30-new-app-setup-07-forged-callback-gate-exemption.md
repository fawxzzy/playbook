# New app setup 07: An install-gate exemption keyed on URL shape could be forged

Source: Finance go-live, 2026-12-29 to 2026-12-30. Part of the new-app-setup set (26 lessons, gates G01 to G26).

## WHAT happened
Reviewer P2 on Finance PR 20: a forged `?code&state` URL kept the install gate open for the tab session. Separately lane A3 found the boot scrubbed `?code&state` before React rendered, so a real sign-in return in a plain tab was redirected to /install.

## WHY (the first wrong assumption)
First wrong assumption: a URL that looks like an OAuth callback is one. Anyone can type it.

## Rule
Key a gate exemption on state the app itself wrote (a sessionStorage pending-sign-in key), never on URL shape, and add a security test that the forged URL stays gated.

## Gate
G10. Check: install.exemption in `new-app-proof.mjs` (keyed on app-written state, security test present). Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Evidence
- Fixed in b1259c9 with a gatePolicy test; `installGateExemptAtBoot` in src/install/bypass.ts.

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule.
