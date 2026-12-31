#!/usr/bin/env node
// design-round parity: the vendored copy of the design-round skill and gates (integrations/claude-design-round) must stay byte-identical to the files
// installed under ~/.claude and to MANIFEST.json (sha256 per file). See docs/DESIGN_ROUND.md.
//
//   node scripts/design-round-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/design-round-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or DESIGN_ROUND_PARITY_HOME)
//   node scripts/design-round-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'hooks/design-round-merge-guard.cjs', role: 'hook', note: 'PreToolUse Bash|PowerShell: no merge of a round option before the pick' },
  { path: 'hooks/picks-publish-gate.cjs', role: 'hook', note: 'existing picks gate, extended: a <meta name="design-round"> page needs a passing structure receipt' },
  { path: 'scripts/design-round-lint.mjs', role: 'cli', note: 'check / pick / status for design-round.json' },
  { path: 'scripts/lib/structure-signature.mjs', role: 'lib', note: 'colour-blind structure signature (layout, screen structure, menus, HUD, picture)' },
  { path: 'scripts/options-page-lint.mjs', role: 'cli', note: 'existing options lint, extended with rule structure-differ and flags --no-structure / --structure-only' },
  { path: 'scripts/tests/design-round-lint.test.mjs', role: 'test', note: 'install-side test: real Chromium and the real ~/.claude layout' },
  { path: 'scripts/tests/design-round-structure.test.mjs', role: 'test', note: 'install-side test: real Chromium, needs skills/options-page/options-shell.html' },
  { path: 'scripts/tests/fixtures/design-round-app.mjs', role: 'test-fixture', note: 'fixture app for the structure tests' },
  { path: 'scripts/tests/picks-publish-gate.test.mjs', role: 'test', note: 'install-side test: needs skills/options-page/picks-tap-snippet.html and picks-page-lint.mjs' },
  { path: 'skills/design-round/SKILL.md', role: 'skill' }
];

const pkg = makeVendorPackage({ id: 'design-round', dirName: 'claude-design-round', schema: 'playbook.design-round-vendor.v1', homeEnv: 'DESIGN_ROUND_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
