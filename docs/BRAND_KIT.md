# Brand kit: one set of tokens, fonts, fox icons and themes

Standing rule (2026-12-30, Zac): "One brand kit: one shared set of tokens, fonts, fox icon files (black/grey, neon lime) and themes that every app pulls from. Build on the themes Finance is already putting in the shared kit."

Lesson: `docs/playbook-notes/2026-12-30-one-brand-kit-shared-tokens-fonts-icons-themes.md`. Skill: `brand-kit` (installed under `~/.claude/skills/brand-kit`, vendored in `integrations/claude-brand-kit/`). Gate: G44 in the `new-app-setup` ladder (wired by the coordinator, not by this package).

## Why

Every app holds its own copy of the brand. The audit of 2026-12-30 (ATLAS `docs/claude/app-audit-20261230/shared-vs-copied.md`, untracked) found one app on the shared kit (Finance) and three with their own tokens and icons (Fitness, Mazer, FawxzzyWeb); FawxzzyWeb holds copies of the Finance and Mazer fox icons. Lesson 37 of the new-app-setup set: after a brand swap the old mint colour stayed in five or more files because each file had its own copy of the value. A copy drifts and nothing says which one is right.

## What exists today (checked 2026-12-30; read before relying on a row)

| Piece | State | Where |
| --- | --- | --- |
| `--fx-*` colour tokens, light and dark, spacing, radius, motion | in the kit, released | `fawxzzy/fawxzzy-app-kit` origin/main `99dbb71`, tag `v0.1.0` (`0361bbb`), `src/theme/tokens.css`. Accent is sage `174 203 169` |
| Font tokens naming Geist and Geist Mono | in the kit as names only: no font file ships | same file |
| Neon lime accent and the measured palette | Finance only, an app override over the kit tokens | Finance origin/main `b4268de`: `src/styles/brand.css`, `scripts/brand.mjs`, `docs/BRAND.md` |
| Fox icon source files | not in the kit. Finance icon v2 (sha256 `f8f48ea6...ec8d92`) and Mazer fox-and-M (sha256 `c7c1d89d...608d59`) live in their own repos. No black/grey variant found | Finance `brand/source/`, Mazer `src/brand/source-art/` |
| Icon pipeline (pinned source, one script, surface table with hashes) | Finance only | `scripts/render-icons.mjs`, `brand/icon-surfaces.json` |
| Self-hosted Geist files, `fonts/fonts.css`, five design files (`ledger`, `vault`, `paper`, `mono`, `bold`) | **UNMERGED**, local only, never pushed or tagged: app-kit branch `preview/i36-app-menu` @ `9bf2caa` | worktree `C:\ATLAS\worktrees\appkit-i36-menu` |

This package does not build the kit. The kit lane owns the files; this page and the check record the standard and enforce it.

## The standard

1. One source: the kit. Colour tokens, font families and files, fox icon source files and themes live in `fawxzzy-app-kit`. Each value is measured once from a pinned source file (path and sha256 recorded) and written with that measurement.
2. Apps pull, never copy: a pinned tag dependency, `@fawxzzy/app-kit/theme/tokens.css` imported, colours used as `rgb(var(--fx-accent))`, fonts as `var(--fx-font-sans)`.
3. An app writes no kit-owned colour, font family, `@font-face`, font file or icon file of its own. Generated icon surfaces are derived files and are allowed; a byte-identical copy of a kit source file is not.
4. Consumers that cannot import (web manifest, `index.html`, the FawxzzyWeb account-host registry, email icons, Roblox) read the kit's `brand/brand-kit.json` through a generator or a consistency test.
5. A brand change is made in the kit first, then each app bumps its pin, regenerates its surfaces and greps the old values out.

## The check

`node ~/.claude/scripts/brand-kit-check.mjs <app-dir> --kit <app-kit dir> [--json]`. Exit 0 OK, 2 FAIL, 1 bad input. Read-only. What the kit owns is read from the kit folder (`tokens.css`, `fonts.css` and font files, `brand/**` icons, optional `brand/brand-kit.json` with schema `fawxzzy.brand-kit.v1`), so the check works on today's kit and enforces lime, fonts and icons the day the kit owns them. A kit that owns nothing is bad input, never a pass.

Output: one line per finding, `FAIL|WARN <rule> <file>[:line] <detail>`, FAIL first, then rule, file, line; a header; last line `RESULT OK|FAIL fail=N warn=M files=K`.

| Rule | Level | Fires when |
| --- | --- | --- |
| `color-hardcoded` | FAIL | an app source file writes a kit colour (hex, `rgb()`, or an RGB triplet); pure black and white are not kit-owned |
| `font-hardcoded` | FAIL | an app writes a kit font family in a `font-family` |
| `font-face-own` | FAIL | an app declares `@font-face` for a kit family |
| `font-file-copied` | FAIL | an app holds a font file byte-identical to a kit font file |
| `icon-copied` | FAIL | an app holds an image byte-identical to a kit icon source |
| `tokens-not-imported` | FAIL | no app source imports `@fawxzzy/app-kit/theme/tokens.css` |
| `fonts-not-imported` | FAIL | the kit ships `fonts/fonts.css` and no app source imports it |
| `color-in-markup` | WARN | a kit colour in html or a web manifest (cannot import: use the generator) |
| `token-override` | WARN | an app re-declares a kit `--fx-*` token (a brand value that belongs in a kit theme) |

Comments, tests, `node_modules`, `dist` and `docs` are ignored.

## Proof the gate fires

- Install side: `node --test ~/.claude/scripts/tests/brand-kit-check.test.mjs` (25 tests): a conforming fixture exits 0; 13 violating fixtures each fail alone with exit 2 and the specific rule; an all-violations app gives a deterministic sorted report; WARN-only cases stay exit 0; bad input exits 1; a no-write test; a mutant-style test.
- Repo CI: `test/scripts/brand-kit-parity.test.mjs` runs the VENDORED check against a fixture kit and two fixture apps (red: hard-codes a kit colour and font family, exit 2; green: pulls them, exit 0), and runs the whole vendored 25-test suite.
- Real run, 2026-12-30, read-only snapshots (`git archive`): Finance `b4268de` against kit `99dbb71` exits 2. `src/install/config.ts:48` writes `#0a0a0c` and `src/styles/brand.css:12` writes `10 10 12`, both the kit canvas colour; 12 WARN `token-override` for the lime values in `brand.css`. Lime is not flagged as a hard-code because the kit does not own it yet: that gap is the point of decision D1.

## Parity

`node scripts/brand-kit-parity.mjs` checks the vendored copy against `MANIFEST.json`; `--installed` checks `~/.claude`; `--write --from` refreshes the vendored copy after a deliberate change on the installed side. Test: `test/scripts/brand-kit-parity.test.mjs`.

## Open decisions (Zac; no value is invented)

- D1 Accent default: sage (kit today) or neon lime (Finance today) as the kit's dark accent, and whether sage stays as a named theme.
- D2 Fonts: Geist for every app, or a per-app display font on top (Mazer self-hosts Space Grotesk and Oxanium). Whether Geist is meant to load is UNKNOWN.
- D3 Fox icon files: which files are the kit's black/grey and neon lime set. They must be delivered and pinned (sha256) before they are measured. Whether every app icon source lives in the kit or only the shared fox is open.
- D4 Themes: which of `ledger vault paper mono bold` become kit themes (waits on the Finance picks page), and whether the ATLAS sage theme standard is retired.
- D5 Roblox: reads `brand/brand-kit.json`; who owns the generated Lua is open.

## Not covered yet

- No retrofit lane: Mazer, Fitness and FawxzzyWeb are reported, not blocked. Apply when an app's brand, theme or icon is touched, and always for a new app.
- The check reads source text: a colour built at run time, an image embedded as base64 or a re-encoded icon is not seen. The G18 live hash-match covers the shipped icon.
- Colour matching is exact, not perceptual: a near-copy of a kit colour is not flagged.
- The kit does not yet ship icons, lime, fonts or themes on `main`, so those rules are proven on fixtures, not on a real kit.
- G44 in `new-app-proof.mjs` (live tier, beside G41) reads the `--json` result recorded in the proof bundle as `brand-kit`; it does not run the check, and a record of an empty kit, zero files or another app folder reads UNKNOWN. Lesson: `docs/playbook-notes/2026-12-31-new-app-setup-44-brand-kit-check.md`.