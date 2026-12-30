#!/usr/bin/env node
// card-log parity: the vendored copy of the approval-card receipts (integrations/claude-card-log) must stay byte-identical to the files
// installed under ~/.claude and to MANIFEST.json (sha256 per file). See docs/CARD_LOG.md.
//
//   node scripts/card-log-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/card-log-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or CARD_LOG_PARITY_HOME)
//   node scripts/card-log-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'hooks/card-log.cjs', role: 'hook', note: 'PreToolUse/PostToolUse AskUserQuestion, Notification, UserPromptSubmit, SessionStart' },
  { path: 'scripts/card-log.mjs', role: 'cli' },
  { path: 'scripts/tests/card-log.test.mjs', role: 'test', note: 'install-side test: needs settings.json and the real ~/.claude layout' },
  { path: 'skills/card-log/SKILL.md', role: 'skill' }
];

const pkg = makeVendorPackage({ id: 'card-log', dirName: 'claude-card-log', schema: 'playbook.card-log-vendor.v1', homeEnv: 'CARD_LOG_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
