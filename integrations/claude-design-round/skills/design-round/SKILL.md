---
name: design-round
description: Standard for every design round (website, Mazer, Finance, Roblox, any app) where Zac picks between options. Each option must change layout, menus, HUD and screen structure, not just colours; ONE comparison link; website looks lab round 1 is the quality bar; NOTHING merges before Zac's pick. Enforced by design-round-lint.mjs (structure-differ), the picks-publish-gate and design-round-merge-guard. Use before briefing workers for, building, or publishing any A/B/C design comparison, "new look", "redesign", "options" or "pick one" round.
---

# Design round standard (Zac 2026-12-30)

Zac, verbatim: "Design rounds (website, Mazer, Finance, Roblox): options have come back looking 'the same but slight diff' twice. Shared design-round skill: each option varies layout, menus, HUD and screen structure, not just colors; one comparison link; website rounds are the quality bar; nothing merged before my pick."

Failure it prevents: PR #285 (Web) came back with A, B and C that "only rearranged the same cards on the page, they weren't new designs" (Zac 2026-12-30), and an earlier round did the same. Lesson note (Playbook): `docs/playbook-notes/2026-12-30-design-round-options-differ-only-in-color.md`. This skill is the page standard; `options-page` is the page shell (pointer line there), `variant-reuse` covers "like X but" reuse, `emulation-harness` and `browser-verify` cover looking at pixels.

## Rules

1. **Each option varies structure, not paint.** Between any two options at least one, normally two or more, of: layout (where blocks sit and how big), menus (bottom tabs vs rail vs drawer vs none), HUD (what status shows, where), screen structure (how many screens/steps, what is on which). Colour, font, opacity, copy, spacing nudges and a moved card are NOT a difference. If the only honest difference is colour, say so in Zac's words (`structureExempt`) before building; otherwise redesign.
2. **ONE comparison link per round.** One page (options-page shell or a hub) that shows all options side by side or one tap apart; the manifest holds exactly one `comparisonPage`. Never one link per option, never a link per message. Update it in place and say "it changed" (see the Mazer picks page). The link passes `preview-link.mjs check`.
3. **Website rounds are the quality bar.** Look at Website looks lab round 1 before briefing anyone: hub https://claude.ai/artifact/MzwGFcaSnBDDwzpPEq1QbR, branch `claude/web-looks-lab-20261230` (worktree `C:\ATLAS\tmp\worktrees\web-looks-lab-20261230`), `LAB-PLAN.md` (three directions: light editorial / dark playful / loud flat colour, each with its own cards, type, layout, nav and background), `scripts/looks/hub.mjs`, `hub-spec*.json`, `audit.mjs`. A Mazer, Finance or Roblox round must be at least that different per option. Rounds 3-4 of that lab were legitimately colour-only (tuning one chosen look): that is the only case for `structureExempt`.
4. **Nothing merged before Zac's pick.** Option branches stay unmerged and undeployed. After his pick, record it with his words and merge only the picked option.
5. **Real app, real frames.** Options are served pages of the real app at phone size (390x844; add `desktop` for web). No SVG mock, no drawing of what it might look like (same as options-page).
6. **Every round is looked at.** Capture each option, Read every PNG, and list differences in plain words per option (layout / menus / HUD / structure) before the link goes out.

## Round brief template (paste into every worker brief for a round)

```
Design round <roundId> for <app>. Zac's words: "<verbatim request>".
Deliver N options (A..). Each option is its own branch off current origin/main, served on its own port, built from the SAME content and functions.
Per option fill in (one line each, no "same as A" except where true):
  Layout:           <where blocks sit, grid/stack/columns, hero or list>
  Menus:            <tab bar / rail / drawer / none; where, how many entries>
  HUD:              <what status shows (coins, score, streak...), where, how big>
  Screen structure: <screens/steps/modals, what lives on which>
  Look:             <colour, type, motion; allowed to differ in addition, never instead>
Rules: every pair must differ on 2+ of the four structural lines; colour/type/copy only does not count.
Comparison: ONE page links all options; manifest design-round.json (roundId, comparisonPage, options[{id,url,pr,branch}], viewports).
Gate: `node ~/.claude/scripts/design-round-lint.mjs check design-round.json` must pass (exit 0) before the link is sent; the page carries <meta name="design-round" content="<roundId>">.
Nothing merges and nothing deploys before Zac's pick. After the pick: `design-round-lint.mjs pick <roundId> --option X --words "<his words>"`, then merge only X.
Reference: website looks lab round 1 (hub link above).
```

## Commands

- `node ~/.claude/scripts/design-round-lint.mjs check <design-round.json>`: captures every option (layout boxes, tree shape, menus, HUD; an edge map for canvas-only games), FAILS a pair with the same structure, writes the receipt `~/.claude/state/design-round-receipts.json`. Exit 0 pass, 1 FAIL, 2 manifest error, 3 UNVERIFIED (unreachable/blank option is never a pass).
- `node ~/.claude/scripts/options-page-lint.mjs <page> --url <served page>`: the same check as rule `structure-differ` inside the options-page lint for a single-app options page (`--structure-only`, `--no-structure`; CONFIG `structureExempt`, `structureMinAxes`).
- `design-round-lint.mjs pick <roundId> --option X --words "..."` and `status [roundId]`.
- Signature library: `scripts/lib/structure-signature.mjs` (axes weights layout 0.12, screen structure 0.10, menus 0.20, HUD 0.20, picture 0.20).

## Enforcement (what fires, what does not)

| Rule | Enforced by | Proof |
|---|---|---|
| 1 options differ in structure | `design-round-lint.mjs check` and options-page-lint `structure-differ` (FAIL) | `tests/design-round-structure.test.mjs` (13), `tests/design-round-lint.test.mjs` |
| 2 publish needs a passing receipt | `hooks/picks-publish-gate.cjs` (PreToolUse Artifact; `<meta name="design-round">`; kill switch `DESIGN_ROUND_GATE=off\|warn`, log `state/picks-gate.jsonl`) | `tests/picks-publish-gate.test.mjs` (6 round cases) |
| 4 nothing merges before the pick | `hooks/design-round-merge-guard.cjs` (PreToolUse Bash\|PowerShell; `gh pr merge`, `git merge`; kill switch `DESIGN_ROUND_MERGE_GUARD=off\|warn`, log `state/design-round-guard.jsonl`) | `tests/design-round-lint.test.mjs` |
| 2 exactly ONE comparison link | manifest validation (`comparisonPage` must be a single string) | `validateManifest` test |
| 3 quality bar, 6 looked at | prose and the brief template only | not enforced |

Gaps (UNVERIFIED by design): `gh api .../merge`, the GitHub web button and auto-merge are not seen by the merge guard; a round that is never registered with `check` has no receipt, so only the file-name/meta trigger catches its comparison page; the structure signature cannot read cross-origin frames or a canvas drawn blank (then UNVERIFIED); whether a structurally different option is also GOOD design is Zac's call, not the lint's.
