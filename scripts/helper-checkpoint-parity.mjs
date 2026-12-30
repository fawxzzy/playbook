#!/usr/bin/env node
// helper-checkpoint parity: the vendored copy of the helper checkpoint trail (integrations/claude-helper-checkpoint) must stay byte-identical to the files
// installed under ~/.claude and to MANIFEST.json (sha256 per file). See docs/HELPER_CHECKPOINT.md.
//
//   node scripts/helper-checkpoint-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/helper-checkpoint-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or HELPER_CHECKPOINT_PARITY_HOME)
//   node scripts/helper-checkpoint-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'hooks/helper-checkpoint.cjs', role: 'hook', note: 'SubagentStart/SubagentStop, PostToolUse/PostToolUseFailure inside a helper, UserPromptSubmit, SessionStart' },
  { path: 'scripts/helper-checkpoint.mjs', role: 'cli' },
  { path: 'scripts/tests/helper-checkpoint.test.mjs', role: 'test', note: 'install-side test: needs settings.json and the real ~/.claude layout' },
  { path: 'skills/helper-checkpoint/SKILL.md', role: 'skill' }
];

const pkg = makeVendorPackage({ id: 'helper-checkpoint', dirName: 'claude-helper-checkpoint', schema: 'playbook.helper-checkpoint-vendor.v1', homeEnv: 'HELPER_CHECKPOINT_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
