# Phone previews: the 3D preview got stuck loading on the owner's iPhone

Source: owner report, 2026-12-30 (Roblox 3D preview). Part of the five-item lesson set of 2026-12-30 (design rounds, brand kit, phone previews, test-mode leak, setup lessons); this is item 3.

## WHAT happened
Failure Mode: a Roblox 3D preview link was sent to the owner and stayed on its loading screen on his iPhone. Nobody had opened the page in a phone browser first. The link had passed the usual checks (the page was built, the link answered, `preview-link.mjs check` was green), but none of them loaded the page at a phone screen size in a phone engine and waited for it to finish loading. A desktop-sized Chromium run does not catch it: WebKit and a 3D context fail differently, and a spinner that never ends looks like a loaded page to a check that only reads the HTTP status.

## WHY (the first wrong assumption)
First wrong assumption: "the link answers and the build is stamped, so the page works on a phone". A link check proves the file is served; it does not prove the page reaches a ready state in iPhone WebKit at 390 or 320 px. A 3D page adds a second gap: emulation on a PC cannot prove the GPU, memory and WebGL limits of a real iPhone.

## Rule
Every preview link is checked at phone size and in a phone browser before the owner gets it: iPhone WebKit and a Chromium phone, each at 390x844 (DPR 3) and 320x568 (DPR 2), a bounded wait for a READY state (never `networkidle`, never an open-ended wait), zero console or page errors, every screenshot Read by the sender, and a receipt written. A page that is still loading, blank or on a spinner at the bound fails. A 3D, WebGL or canvas page also needs a canvas that drew, is sent only with the words EMULATED ONLY, and needs a Phone Checks row for that build, because emulation is not an iPhone.

## Gate
Installed side (`~/.claude`), vendored here as `integrations/claude-phone-preview-gate/`:
- `scripts/phone-preview-gate.mjs` (`capture`, `looked`, `phone-row`, `verdict`, `show`) writes the receipt `state/phone-previews/<id>.json` (schema `phone-preview.v1`).
- `scripts/preview-link.mjs check` refuses a link with no passing receipt (exit 4) and prints `SAY WITH THE LINK: EMULATED ONLY` for a heavy page.
- `hooks/stop-wrap.cjs` blocks a final reply that carries a tunnel link with no passing receipt (reason `phone`).
- Kill switch `PHONE_PREVIEW_GATE=on|warn|off`; a one-off bypass needs `--no-phone` with a reason of 20+ characters.
Page: [`docs/PHONE_PREVIEW_GATE.md`](../PHONE_PREVIEW_GATE.md). Install-side test: `scripts/tests/phone-preview-gate.test.mjs`, with eight fixture pages: red without the receipt, red on a stuck spinner, red on a load event that never fires, red on a console error, red on a 3D page that never drew or that declares ready over a flat canvas; green on a ready page and a settled page. Repo CI runs the parity test only.

## Decision
Extend the existing emulation tooling (`phone-shot.mjs` engines, `preview-link.mjs`, the Stop hook) rather than add a new harness; the standard for the app itself stays [`docs/EMULATION_HARNESS.md`](../EMULATION_HARNESS.md) (rule `requireEmulationHarness`). The gate proves "loaded in emulated phone engines and looked at"; it states that it does not prove a real iPhone, and for 3D it requires the Phone Checks row so the real-phone check is tracked, not forgotten.

## Evidence
- The stuck-spinner fixture fails all four cells at the bound and `check` exits 4; the same fixture with a ready marker passes and `check` passes. Counts and names are in the PR body.
- Not reproduced: the original Roblox page itself. The gate is proven against fixtures that stand in for its failure (stuck spinner, load that never finishes, 3D that never draws).

## Status
Recorded 2026-12-30. Gate installed and vendored by this PR. Earlier open follow-ups (closed by F2 below): tunnel links in replies are Stop-hook enforced, artifact and deployed links only through `preview-link.mjs check`; `options-link.mjs` calls the link check directly; the `looked` step is an attestation that cannot prove the PNGs were Read.
Follow-up F2, 2026-12-31: the four link kinds the gate missed are now covered. `options-link.mjs remake` runs the phone step (exit 6 with `NOT SENDABLE YET` until a receipt), `tunnel start` marks its row `phone: pending`, and the Stop hook blocks artifact and deployed preview links with no receipt (see the page section `What counts as a preview`). Still open: automatic capture on every `check` (only opt-in `--capture` exists), and real-phone behavior stays unverified.
