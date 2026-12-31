#!/usr/bin/env node
// harness-leak-gate parity: the vendored copy of the harness leak gate (integrations/claude-harness-leak-gate) must stay byte-identical to the files
// installed under ~/.claude and to MANIFEST.json (sha256 per file). See docs/HARNESS_LEAK_GATE.md.
//
//   node scripts/harness-leak-gate-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/harness-leak-gate-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or HARNESS_LEAK_GATE_PARITY_HOME)
//   node scripts/harness-leak-gate-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FIXTURE_NOTE = 'fixture site for the gate test (built dist plus config)';
const fixture = (p, note) => ({ path: `scripts/tests/fixtures/harness-leak-gate/${p}`, role: 'fixture', note: note || FIXTURE_NOTE });
const FILES = [
  { path: 'scripts/harness-leak-gate.mjs', role: 'cli', note: 'the static check runs anywhere; the launch check needs scripts/lib/pw.mjs and Playwright WebKit on the install side' },
  { path: 'scripts/tests/harness-leak-gate.test.mjs', role: 'test', note: 'install-side test: the launch cases need Playwright WebKit; repo CI runs the static replay in test/scripts/harness-leak-gate-parity.test.mjs' },
  { path: 'skills/harness-leak-gate/SKILL.md', role: 'skill' },
  fixture('clean/config.json', 'GREEN fixture: nothing leaks, a new player lands on Home'),
  fixture('clean/dist/index.html'),
  fixture('clean/dist/app.js'),
  fixture('leaky/config.json', 'RED fixture: harness markers, hooks and modules ship, and a param and a storage key open a test level'),
  fixture('leaky/dist/index.html'),
  fixture('leaky/dist/app.js'),
  fixture('leaky/dist/app.js.map'),
  fixture('poisoned/config.json', 'RED only in the launch check: a stale storage key built at run time opens a test level'),
  fixture('poisoned/dist/index.html'),
  fixture('poisoned/dist/app.js'),
  fixture('newplayer-test-level/config.json', 'RED on the first launch: a new player lands on a test level (the 2026-12-30 shape)'),
  fixture('newplayer-test-level/dist/index.html'),
  fixture('newplayer-test-level/dist/app.js')
];

const pkg = makeVendorPackage({ id: 'harness-leak-gate', dirName: 'claude-harness-leak-gate', schema: 'playbook.harness-leak-gate-vendor.v1', homeEnv: 'HARNESS_LEAK_GATE_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));