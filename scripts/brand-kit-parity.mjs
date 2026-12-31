#!/usr/bin/env node
// brand-kit parity: the vendored copy of the brand-kit standard and its check (integrations/claude-brand-kit) must stay byte-identical to the files
// installed under ~/.claude and to MANIFEST.json (sha256 per file). See docs/BRAND_KIT.md.
//
//   node scripts/brand-kit-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/brand-kit-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or BRAND_KIT_PARITY_HOME)
//   node scripts/brand-kit-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'scripts/brand-kit-check.mjs', role: 'cli', note: 'read-only check: node brand-kit-check.mjs <app-dir> --kit <app-kit dir> [--json]; exit 0 OK, 2 FAIL, 1 bad input' },
  { path: 'scripts/tests/brand-kit-check.test.mjs', role: 'test', note: 'install-side test (node --test): red fixture per rule, green fixture, mutant and no-write cases; needs only the sibling script' },
  { path: 'skills/brand-kit/SKILL.md', role: 'skill' }
];

const pkg = makeVendorPackage({ id: 'brand-kit', dirName: 'claude-brand-kit', schema: 'playbook.brand-kit-vendor.v1', homeEnv: 'BRAND_KIT_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));