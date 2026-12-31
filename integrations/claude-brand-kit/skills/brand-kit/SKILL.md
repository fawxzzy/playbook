---
name: brand-kit
description: Use when an app, preview, theme, icon, logo, accent colour, font or brand change touches how an app looks, when starting a new app (Finance, Mazer, Fitness, FawxzzyWeb, later Roblox), or before saying a brand is "done". ONE shared brand kit (colour tokens incl. black/grey and neon lime, fonts, fox icon source files, themes) lives in @fawxzzy/app-kit and every app PULLS it; an app that hard-codes a kit value fails `brand-kit-check.mjs`.
---

# brand-kit: one set of tokens, fonts, fox icons and themes, pulled not copied

**Zac 2026-12-30:** "One brand kit: one shared set of tokens, fonts, fox icon files (black/grey, neon lime) and themes that every app pulls from. Build on the themes Finance is already putting in the shared kit."
Lesson: Playbook `docs/playbook-notes/2026-12-30-one-brand-kit-shared-tokens-fonts-icons-themes.md`. Page: `docs/BRAND_KIT.md`. Check: `node ~/.claude/scripts/brand-kit-check.mjs <app-dir> --kit <app-kit dir> [--json]` (exit 0 OK, 2 FAIL, 1 bad input). Tests: `node --test ~/.claude/scripts/tests/brand-kit-check.test.mjs`.
Sits beside, never repeats: `new-app-setup` (G15-G19 icon and colour gates, G37 one measured brand file, G41 shared shell), `variant-reuse` (same core, config only), ATLAS `docs/standards/APP-BLUEPRINT.md` items 8, 10, 11.

## What exists TODAY versus what is only proposed (read before relying on any row)
| Piece | State | Where (sha) |
| --- | --- | --- |
| Colour tokens `--fx-*` (RGB triplets, dark / light / system, spacing, radius, motion) | in the kit, released | app-kit `src/theme/tokens.css`, origin/main `99dbb71`, tag `v0.1.0` = `0361bbb`. Accent is the old sage `174 203 169`; canvas `10 10 12` |
| Font tokens `--fx-font-sans/-mono` naming Geist, Geist Mono | in the kit, names only: NO font files ship, so apps render the platform font | same file |
| Lime accent (`#b3ed37`, deep `#7ea727`, ink `#58741b`, gold `#c9900c`, tile fill `#101010`) | in Finance ONLY, as an override file; measured from the pinned icon | Finance origin/main `b4268de`: `src/styles/brand.css`, `scripts/brand.mjs` BRAND, `docs/BRAND.md` |
| Fox icon sources | NOT in the kit. Two exist outside it: Finance icon v2 (black fox, lime ring and eyes, gold coin, sha256 `f8f48ea6...ec8d92`, `brand/source/fawxzzy-finance-icon-v2.png`) and Mazer fox-and-M (sha256 `c7c1d89d...608d59`, `src/brand/source-art/mazer-logo-original-1254.png`, Mazer main `815a50a4`). FawxzzyWeb holds copies (its own notes say byte copies; hashes not compared here). A black/grey variant: UNKNOWN, no file found | see Decision D3 |
| Icon pipeline (pinned source, one script, surface table with per-row sha256) | Finance only (`scripts/render-icons.mjs`, `brand/icon-surfaces.json`); blueprint item 11 assumes it moves to a dev-tools package | Finance `b4268de` |
| Self-hosted Geist woff2 + `fonts/fonts.css`, 5 design files (`ledger vault paper mono bold`, selected by `data-fx-design`, structural tokens only, every value = today's default, no colours) | **UNMERGED, local only**: app-kit branch `preview/i36-app-menu` @ `9bf2caa` (worktree `C:\ATLAS\worktrees\appkit-i36-menu`), not pushed, not released, not tagged. Do not cite as existing | bundles in `C:\ATLAS\docs\claude\app-audit-20261230\bundles\` |
| ATLAS sage theme pack and `BRANDING-ASSET-PIPELINE.md` (sigil master -> synced copies -> drift check) | older ATLAS standards; the live apps use `--fx-*`, not the sage pack | ATLAS `docs/standards/FAWXZZY-THEME-STANDARD.md`; blueprint item 10 marks the conflict UNKNOWN (owner) |

Only Finance consumes the kit; Fitness, Mazer and FawxzzyWeb hold their own tokens and icons (audit `C:\ATLAS\docs\claude\app-audit-20261230\shared-vs-copied.md`). No Playbook rule retrofits them: apply this when an app's brand, theme or icon is touched, and always for a new app.

## The standard
1. **One source: the kit.** Brand values live in `fawxzzy/fawxzzy-app-kit` and nowhere else: colour tokens (dark and light, incl. the black/grey neutrals and the neon lime accent), font families and the font files that serve them, fox icon source files, themes. Each value is measured ONCE from the pinned brand source file (path + sha256 recorded, G15/G16) and written with that measurement (G37). Nobody types a colour from memory or from a note.
2. **Apps pull, never copy.** Pinned tag dependency (`github:fawxzzy/fawxzzy-app-kit#vX.Y.Z`, lockfile resolves a sha: G41). Order of imports in the app entry: `@fawxzzy/app-kit/theme/tokens.css`, then `@fawxzzy/app-kit/fonts/fonts.css` once the kit ships it, then an optional kit theme file. Colours are used as `rgb(var(--fx-accent))`, fonts as `var(--fx-font-sans)`. An app brand override file (`src/styles/brand.css` today) is a kit gap: the value moves into the kit as a theme, then the file goes.
3. **Icons: the kit owns the shared fox files, the app owns its own pinned variant.** An app's pinned source (G15) is either a reference to a kit file (kit path + sha256 in the surface table, no second copy) or, for an app-specific icon the kit does not hold, its own pinned file. Surfaces (manifest, apple-touch, maskable, favicon, splash, share image, email, OAuth and portal card) are GENERATED from the source by the app's script, never hand-edited, one surface table with a live hash-match (G17, G18). Generated outputs are derived files, so they are not "copies"; a byte-identical copy of a kit source file is.
4. **Consumers that cannot import** (web manifest `theme_color`, `index.html`, the account-host theme registry `supabase/functions/_shared/auth-theme.mjs` in FawxzzyWeb, email icons, Roblox) get the value from the kit's machine-readable `brand/brand-kit.json` (`fawxzzy.brand-kit.v1`: colors, fonts, icons with sha256) through a generator or a consistency test against it (G37), never by typing the value.
5. **Themes** are a second axis over the light/dark mode, selected on `<html>` (`data-fx-design="<name>"` in the unmerged kit branch), set only `--fx-*` tokens, and live in the kit. App-specific selectors stay in the app.
6. **One accent per brand, derived from the icon** (G19): the same on app, portal and email; contrast measured, not assumed (Finance `docs/BRAND.md` has the table: lime fails on a light canvas, so light uses lime ink).

## What a brand change touches (do all, in this order)
1. Replace or add the source file in the KIT; record path, sha256, measured palette (`BRAND` constants) in one kit file; update `brand/brand-kit.json`; tests in the kit; tag a release.
2. Each app: bump the pin (lock sha), regenerate its icon surfaces, grep the OLD values out of the repo (lesson 37: the old mint stayed in 5+ files), update consumers that cannot import (manifest, `index.html`, account-host registry, email icons), run `brand-kit-check.mjs`, then the G18 live hash-match and G19 theme proof after deploy.
3. Never in the same lane as a UI redesign: a brand swap and a layout change are separate PRs (see `options-page` for design rounds).

## Who owns what
- **Kit repo (app-kit lane):** the files and `brand-kit.json`. This skill and the check do not build the kit.
- **Playbook:** the standard and the check (this skill, `brand-kit-check.mjs`, the lesson, `docs/BRAND_KIT.md`).
- **Zac:** every brand decision below; apps and agents do not pick colours, fonts or icons.

## Open decisions (Zac; do not invent values for any of them)
- **D1 Accent default.** Kit default stays sage `174 203 169`, or the kit default (or a named theme) becomes the neon lime Finance already uses? Evidence: Finance `b4268de` is lime; kit and ATLAS sage pack are sage. Recommendation: lime as the kit's dark accent, sage kept as a named theme only if some app still needs it.
- **D2 Fonts.** One family for all apps (Geist, as the kit tokens already name it) or a per-app display font on top (Mazer self-hosts Space Grotesk and Oxanium)? Whether Geist is meant to load is UNKNOWN (blueprint item 8).
- **D3 Fox icon files.** Which files are the kit's "fox icon files (black/grey, neon lime)": needs the delivered files from Zac (pinned the moment they arrive, then measured). Finance v2 and Mazer fox-and-M exist; a black/grey variant was not found. Is every app icon source held in the kit, or only the shared fox?
- **D4 Themes.** Which of the five designs (`ledger vault paper mono bold`) become kit themes: waits on Zac's picks page (Finance redesign, memory `project-finance-redesign-preview-2026-12-30`). Also whether `FAWXZZY-THEME-STANDARD.md` (sage pack) is retired.
- **D5 Roblox.** The kit is web CSS; Roblox needs the same values as data. Recommendation: Roblox reads `brand/brand-kit.json`; who owns the generated Lua is open.

## Using the check
`node ~/.claude/scripts/brand-kit-check.mjs C:/path/to/app --kit C:/ATLAS/repos/fawxzzy-app-kit` (snapshot the kit and the app with `git archive origin/main -o x.tar`; the check reads folders, never the network). What the kit owns is READ from the kit folder (tokens.css, fonts.css and font files, `brand/**` icons, `brand/brand-kit.json`). Findings: `FAIL color-hardcoded | font-hardcoded | font-face-own | font-file-copied | icon-copied | tokens-not-imported | fonts-not-imported`; `WARN color-in-markup | token-override`. Comments, tests, `node_modules`, `dist` and `docs` are ignored. A kit that owns nothing is bad input (exit 1), not a pass.
Real run (2026-12-30, read-only snapshots): Finance `b4268de` against kit `99dbb71` = exit 2: `src/install/config.ts:48 #0a0a0c` and `src/styles/brand.css:12 10 10 12` are kit values written out (kit canvas and on-accent), plus 12 WARN for the lime overrides in `brand.css`. Lime itself is not flagged until it lives in the kit: that is the gap, reported as WARN.
