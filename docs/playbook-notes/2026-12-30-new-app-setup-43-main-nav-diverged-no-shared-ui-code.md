# New app setup 43: Fitness and Mazer have different main navs and share no main-nav UI code

Source: Finance app audit and nav read-back, 2026-12-30. Part of the new-app-setup set (43 lessons, gates G01 to G43; lessons 29 to 43 were added after the first 28).

## WHAT happened
Lesson 41 and the shared UI blueprint (`docs/standards/APP-BLUEPRINT.md` in `fawxzzy/atlas`, ATLAS PR #255, sent 2026-12-30) treat the main nav as an open owner decision between a header drop-down (Mazer) and a bottom tab bar (Fitness, Finance). What they do not record is the date and the reason the two diverged. Read-only checks on `origin/main` of each repo (no working tree touched, no fetch run for this lesson):
- Fitness replaced its header app menu with a bottom tab bar on 2026-11-26: commit `0a73128f4` ("feat(nav): bottom tab bar replaces the app menu", merged as PR #321 `a4922e3aa`). The commit removes `AppNav`, `ScreenHeaderMenu` and `src/lib/app-menu.ts` and adds `AppTabBar` with one route-to-visibility rule (`src/lib/app-tabs.ts`). Fitness `origin/main` was `a07ec0b63` when read.
- Mazer (`origin/main` `1c96588e`) still has the header menu and its drop-down, drawn by the game scene (`src/legacy-runtime/legacyHeaderControl.ts`, `legacyMenu*.ts`, 21 `legacy*Menu*` files). Mazer is a Phaser canvas app with no React dependency; Fitness is a Next.js and React app. The two navs are different technologies, so there is no main-nav component they could import from one place.
- `@fawxzzy/app-kit` (`origin/main` `99dbb71`) has no nav module. It has the layout shell and the `.fx-dock` CSS class, and the dock is measured by `src/layout`. Neither Mazer nor Fitness depends on the kit (no match in `package.json`, lockfile or `src`); only Finance does (`github:fawxzzy/fawxzzy-app-kit#v0.1.0` at `b4268de`).

Claim check (the request said: "Fitness moved to bottom tabs on Nov 26, so no two apps share UI code"):
| Sub-claim | Result |
|---|---|
| Fitness moved to bottom tabs on 2026-11-26 | confirmed (commit `0a73128f4`, 11:17 -05:00, PR #321) |
| Mazer uses a header drop-down | confirmed (scene-owned panel, `legacyFrontDoorStartGate.ts`) |
| Mazer and Fitness share no main-nav UI code | confirmed (canvas scene vs React component, neither imports the kit) |
| No two apps share UI code at all | not confirmed as stated: Finance imports shell, theme, install and auth pieces from the kit; it also hand-ported install and sign-in files (lesson 41). The main nav is the part that is shared by nobody |

## WHY (the first wrong assumption)
First wrong assumption: "the apps have a common main nav, so a new app can copy it." There are two navs on two stacks, and the kit does not yet carry either as a module. A new app that copies one builds a third implementation.

## Rule
The main-nav pattern is chosen once, from the kit, and recorded. Two apps with different navs are an open owner decision, never "shared code". Until the owner decides, a new app takes its main nav from the kit in either form (the kit layout and `fx-dock` class today, an `app-kit/nav` module once it lands) and never builds its own.

## Gate
G43 (checklist item recorded by hand in bundle.checklist). The note names the main-nav pattern the app uses (header drop-down or bottom tab bar) and that it comes from the kit. If the apps in the bundle's comparison use different patterns, the note lists it as an open owner decision. Defers to G41 (`new-app-proof.mjs reuse`) for the copy scan; G43 adds the recorded pattern, not a second scan. Gate ids are defined in the skill `new-app-setup` (`~/.claude/skills/new-app-setup/SKILL.md`) and checked by `~/.claude/scripts/new-app-proof.mjs`.

## Decision
Links, not repeats: lesson 41 (`2026-12-30-new-app-setup-41-app-did-not-reuse-shared-patterns.md`, gate G41) and the blueprint (ATLAS PR #255) own the reuse rule and the ranked kit backlog. This lesson adds only the dated divergence and its meaning: the drop-down vs bottom-tab choice is open and has no shared code behind either side. Open owner question (Finance picks page, Q1): header drop-down as in Mazer, or bottom tab bar as in Fitness since 2026-11-26 and Finance today. If the drop-down wins, the menu module lands in the kit first (tagged release), then Finance imports it; if the tab bar wins, `AppTabBar` moves into the kit the same way.

## Evidence
- Fitness `git log origin/main`: `0a73128f4` 2026-11-26T11:17:44-05:00 and merge `a4922e3aa` 2026-11-26T11:31:00-05:00; `src/components/AppTabBar.tsx` and `docs/mobile-shell-contract.md` on `origin/main`.
- Mazer `git show origin/main:package.json`: `phaser` dependency, no `react`; header menu files under `src/legacy-runtime/`.
- App-kit `git ls-tree origin/main`: no nav module; Fitness and Mazer `git grep` for the kit: no match.
- Gate tests: the G43 cases in `~/.claude/scripts/tests/new-app-proof.test.mjs` (no record is UNKNOWN, a note that names no nav pattern is UNKNOWN, a failed item is FAIL, a filled item passes).

## Status
Recorded 2026-12-30. Docs only: the gate lives in the new-app-setup skill and `new-app-proof.mjs`; this lesson adds no blocking Playbook rule. The drop-down vs tab bar decision stays open with the owner.
