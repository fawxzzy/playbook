#!/usr/bin/env node
// session-post parity: the vendored copy of "sessions tell the owner" (integrations/claude-session-post) must stay byte-identical
// to the files installed under ~/.claude and to MANIFEST.json (sha256 per file). See docs/SESSION_POST.md. The wake-mod half of the
// rule (the quiet prompt) lives in skills/open-work-wake and is vendored with integrations/claude-open-work.
//
//   node scripts/session-post-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/session-post-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or SESSION_POST_HOME)
//   node scripts/session-post-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'hooks/session-post-gate.cjs', role: 'stop-hook' },
  { path: 'scripts/session-post-lib.cjs', role: 'script' },
  { path: 'scripts/session-post.mjs', role: 'cli' },
  { path: 'scripts/tests/session-post.test.mjs', role: 'test', note: 'install-side test: needs scripts/open-work-lib.cjs, settings.json and the wake mod under the real ~/.claude layout' },
  { path: 'skills/session-post/SKILL.md', role: 'skill' }
];

const pkg = makeVendorPackage({ id: 'session-post', dirName: 'claude-session-post', schema: 'playbook.session-post-vendor.v1', homeEnv: 'SESSION_POST_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
