# Phone preview gate: checked at phone size, in a phone browser, before the link

Standing rule (2026-12-30): every preview link is loaded at phone size in a phone browser engine and looked at before the owner gets it. A page that is still loading at the bound is not a preview.

## Why

On 2026-12-30 the Roblox 3D preview link stayed on its loading screen on the owner's iPhone. Nobody had opened it in a phone browser first, and the link checks in use proved only that the file was served. Lesson: [`playbook-notes/2026-12-30-phone-preview-stuck-loading-on-iphone.md`](playbook-notes/2026-12-30-phone-preview-stuck-loading-on-iphone.md).

The standard for the app itself (test mode, state jump, device matrix, playthrough) stays in [`EMULATION_HARNESS.md`](EMULATION_HARNESS.md) and the rule `requireEmulationHarness`. This gate is the narrower step before a link is sent: did this exact page reach a ready state on a phone-size screen, and did somebody look.

## What the gate does

Installed under `~/.claude` (source of truth), vendored at `integrations/claude-phone-preview-gate/`.

| Step | Command | Result |
| --- | --- | --- |
| 1. Capture | `node ~/.claude/scripts/phone-preview-gate.mjs capture --url <page> [--deliver <link>] [--marker <preview-...>] [--heavy] [--bound-ms 20000]` | Loads the page in four cells and writes `state/phone-previews/<id>.json` (schema `phone-preview.v1`) plus one PNG per cell. Exit 3 when a cell fails. |
| 2. Look | Read every PNG, then `... looked --receipt <id> --observed "<40+ characters of what the phone-size pages showed>"` | Binds the description to the PNG hashes. |
| 3. Heavy pages only | `... phone-row --receipt <id> --id <row-id> --project <p>` | Adds the Phone Checks row for this build (closeout skill section 6, "Phone check list"). |
| 4. Link check | `node ~/.claude/scripts/preview-link.mjs check <link> [--marker m] [--phone-row id]` | Refuses (exit 4) without a passing receipt. For a heavy page it prints `SAY WITH THE LINK: EMULATED ONLY ...`. |
| Stop hook | `hooks/stop-wrap.cjs`, reason `phone` | Blocks a final reply that carries a tunnel link, or a claude.ai artifact or deployed link declared a preview, with no passing receipt; a heavy page needs the words EMULATED ONLY in the reply. |
| Options link | `node ~/.claude/scripts/options-link.mjs remake ...` | After the public probe it runs the same phone step as `check`; with no receipt it prints `NOT SENDABLE YET (phone gate pending): <url>` and exits 6, tunnel left up for capture. Flags `--phone-receipt`, `--phone-row`, `--capture`, `--no-phone`. |

Cells (all four required): iPhone WebKit and a Chromium phone, each at 390x844 at DPR 3 and at 320x568 at DPR 2. Per cell: `domcontentloaded`, never `networkidle`, then a bounded wait (default 20 s, at most 60 s) for READY. READY is the page's own `data-preview-ready` (`false` or `0` means not yet), a `--ready-selector`, or, if nothing is declared, a complete document with no visible spinner or "Loading" text and visible content. At the bound, a spinner, a blank page or a load that never finishes is a FAIL. Any console error, page error, HTTP status of 400 or more, or failed request is a FAIL (`--ignore-error` is recorded in the receipt). A 3D, WebGL or canvas page (detected, or `--heavy`) must also have a canvas that drew more than one colour; a page that declares ready over a flat canvas is still refused.

A receipt passes only when: all four cells are in, each ready inside the bound; zero errors; each screenshot still on disk with an unchanged hash; the `looked` description covers every PNG; the receipt is younger than 24 h (`PHONE_PREVIEW_MAX_AGE_H`), is for the marker of this build, and is not older than the last rebuild.

## Heavy pages (3D, WebGL, canvas)

Emulation on a PC cannot prove an iPhone's GPU, memory or WebGL limits. A heavy page passes the capture and is then labelled EMULATED ONLY: the message with the link must say so, and a Phone Checks row for this build must exist. It stays "not verified" until the owner's phone confirms; when his row is marked ok after the capture the label becomes "checked on a real phone".

## What counts as a preview (F2, 2026-12-31)

`previewKind(url)` in `scripts/lib/phone-preview-lib.cjs` is the one rule, https only:

- tunnel: `https://<one label>.trycloudflare.com`.
- artifact: `https://claude.ai/artifact/<id>` or `https://claude.ai/code/artifact/<id>`. The gallery (`/code/artifacts`), `/chat` and `/settings` are not.
- deployed: `*.vercel.app`, `fawxzzy.com` and its subdomains (suffix match on a dot boundary, so `notvercel.app` and `fawxzzy.com.evil.io` are not).
- Not previews, never blocked: localhost and LAN addresses, github.com, docs, vercel.com dashboards, any http url.

A tunnel link always needs the receipt. An artifact or deployed link is a preview, and needs one, when `check` or `options-link` logged it (`state/link-checks.jsonl`, last 24 h), a receipt exists for it, or its line in the reply says "preview". A report, the Phone Checks page or a `Live at https://fawxzzy.com` line is left alone. Each ok row carries `phone: receipt:<id> | bypass | off | warn | pending`; `tunnel start` and `options-link remake` write `pending` and print `NOT SENDABLE YET`. A `bypass` or `off` row waives the Stop hook for that link. `PHONE_PREVIEW_GATE=off|warn` never blocks the hook.

## Kill switch, bypass, log

- `PHONE_PREVIEW_GATE=on|warn|off` (default `on`). `warn` prints the refusal and lets the link through; `off` skips the gate and says so.
- `preview-link.mjs check <link> --no-phone "<reason, 20+ characters>"` is a logged one-off bypass.
- Receipts live in `state/phone-previews/` (override `PHONE_PREVIEW_HOME`).

## Proof

Install-side test `scripts/tests/phone-preview-gate.test.mjs` (needs Playwright with WebKit and Chromium) runs fixture pages from `scripts/tests/fixtures/phone-preview/`: `ready.html` and `settled.html` pass (green); `stuck.html` (a spinner and "Loading..." forever, the Roblox shape), `hang.html` (a load event that never fires), `console-error.html`, `scene3d-blank.html` (a canvas that never draws) and `scene3d-lies.html` (declares ready over a flat canvas) fail (red); a link with no receipt is refused by the gate and by `preview-link.mjs check`; `scene3d.html` is heavy and may not be sent without the Phone Checks row; the kill switch and the Stop hook have their own cases.

Repo CI runs `test/scripts/phone-preview-gate-parity.test.mjs`: the vendored copy is byte-identical to `MANIFEST.json`, drift, a missing file and an extra file are caught, and the vendored receipt lib refuses an unlooked, stuck, incomplete, wrong-build, old or tampered receipt. CI does not run a browser.

## Not proven

- Emulation is not a real iPhone: WebKit on Windows has no real Safari GPU, memory limits or home-screen mode, and draws variable fonts at their default instance. A real phone check is a Phone Checks row.
- The original Roblox page was not reproduced; the gate is proven against fixtures that stand in for its failure.
- `looked --observed` is an attestation. Nothing can prove the PNGs were Read.
- The Stop hook decides what is a preview by url shape and a declaration, not by intent: see `What counts as a preview`. A reply that says "preview" on a line with an unrelated claude.ai artifact link can be blocked (bypass: `--no-phone` on `check`, or `PHONE_PREVIEW_GATE=warn`); a preview link that is neither checked, received nor called a preview in its line is not seen.
- `check --capture` is opt-in: automatic capture on every `check` is not done, and a capture still needs a `looked` step by someone who Read the PNGs.
- Pages behind a sign-in cannot be captured without a session.

## Where it lives

The installed side (`~/.claude`) is the source of truth. `integrations/claude-phone-preview-gate/` is a byte-identical copy checked against `MANIFEST.json` by `node scripts/phone-preview-gate-parity.mjs` (shared core `scripts/claude-vendor-parity.mjs`; `--installed` compares the live install, `--write --from` re-vendors after an intended change). `scripts/preview-link.mjs` and `hooks/stop-wrap.cjs` are existing installed files changed by this rule; the rest of their packages is not vendored yet. The test and fixtures are install-side files kept for review.
