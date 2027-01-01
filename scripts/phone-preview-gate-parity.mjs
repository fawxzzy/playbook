#!/usr/bin/env node
// phone-preview-gate parity: the vendored copy of "every preview is checked at phone size and in a phone browser before the link"
// (integrations/claude-phone-preview-gate) must stay byte-identical to the files installed under ~/.claude and to MANIFEST.json
// (sha256 per file). See docs/PHONE_PREVIEW_GATE.md. preview-link.mjs and stop-wrap.cjs are vendored here because the rule changed them;
// the rest of those two packages is not vendored yet.
//
//   node scripts/phone-preview-gate-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/phone-preview-gate-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or PHONE_PREVIEW_PARITY_HOME)
//   node scripts/phone-preview-gate-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

const FIXTURE_NOTE = 'install-side fixture page for scripts/tests/phone-preview-gate.test.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'scripts/phone-preview-gate.mjs', role: 'cli' },
  { path: 'scripts/lib/phone-preview-lib.cjs', role: 'script' },
  { path: 'scripts/preview-link.mjs', role: 'cli', note: 'changed by this rule: check runs the phone gate first and prints SAY WITH THE LINK for a heavy page' },
  { path: 'scripts/options-link.mjs', role: 'cli', note: 'F2 (2026-12-31): remake runs the phone step after the public probe; exit 6 = not sendable yet' },
  { path: 'scripts/lib/link-check.mjs', role: 'script', note: 'F2: checkLink takes extra fields (phone: receipt:<id>|bypass|off|pending) for the link-checks row' },
  { path: 'hooks/stop-wrap.cjs', role: 'stop-hook', note: 'changed by this rule: reason "phone" blocks a tunnel, artifact or deployed preview link with no passing phone receipt (F2: artifact and deployed added)' },
  { path: 'scripts/tests/phone-preview-gate.test.mjs', role: 'test', note: 'install-side test: needs the real ~/.claude layout and Playwright (WebKit and Chromium)' },
  { path: 'scripts/tests/phone-preview-gaps.test.mjs', role: 'test', note: 'F2 install-side test (scratch homes via env); covers options-link, artifact, deployed and tunnel start' },
  ...['console-error', 'hang', 'ready', 'scene3d-blank', 'scene3d-lies', 'scene3d', 'settled', 'stuck'].map((name) => ({
    path: `scripts/tests/fixtures/phone-preview/${name}.html`,
    role: 'fixture',
    note: FIXTURE_NOTE
  }))
];

const pkg = makeVendorPackage({ id: 'phone-preview-gate', dirName: 'claude-phone-preview-gate', schema: 'playbook.phone-preview-gate-vendor.v1', homeEnv: 'PHONE_PREVIEW_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
