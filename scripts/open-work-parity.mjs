#!/usr/bin/env node
// open-work parity: the vendored copy of the anti-stall rule (integrations/claude-open-work) must stay byte-identical to the
// files installed under ~/.claude, and to MANIFEST.json (sha256 per file). See docs/OPEN_WORK.md.
//
//   node scripts/open-work-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/open-work-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or OPEN_WORK_HOME)
//   node scripts/open-work-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (after the
//                                                               installed side changed on purpose; commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. `machineLocal` files carry one install-specific
 *  path constant (the wake mod's HOME), so the installed check only requires them to exist. */
const FILES = [
  { path: 'hooks/open-work-gate.cjs', role: 'stop-hook' },
  { path: 'hooks/open-work-start.cjs', role: 'session-start-hook' },
  { path: 'scripts/open-work-lib.cjs', role: 'script' },
  { path: 'scripts/open-work.mjs', role: 'cli' },
  { path: 'scripts/tests/open-work.test.mjs', role: 'test', note: 'install-side test: needs hooks/stop-wrap.cjs and the real ~/.claude layout' },
  { path: 'skills/open-work/SKILL.md', role: 'skill' },
  { path: 'skills/open-work-wake/tsconfig.json', role: 'wake' },
  { path: 'skills/open-work-wake/.claude-plugin/plugin.json', role: 'wake' },
  { path: 'skills/open-work-wake/hooks/hooks.json', role: 'wake' },
  { path: 'skills/open-work-wake/hooks/register.ts', role: 'wake', machineLocal: true },
  { path: 'skills/open-work-wake/hooks/register.test.ts', role: 'wake-test', machineLocal: true }
];

const pkg = makeVendorPackage({ id: 'open-work', dirName: 'claude-open-work', schema: 'playbook.open-work-vendor.v1', homeEnv: 'OPEN_WORK_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
