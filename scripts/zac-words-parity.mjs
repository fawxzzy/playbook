#!/usr/bin/env node
// zac-words parity: the vendored copy of "no quote, no claim" (integrations/claude-zac-words) must stay byte-identical to the files installed
// under ~/.claude and to MANIFEST.json (sha256 per file). See docs/ZAC_WORDS.md. spec-brief.mjs and its lib are vendored here because the
// rule changed them (`save` needs `--where`/`--unverified`, `check` reads the receipt); the rest of the spec-brief package is not vendored yet.
//
//   node scripts/zac-words-parity.mjs [--check]                 vendored copy vs MANIFEST.json (what CI runs)
//   node scripts/zac-words-parity.mjs --installed [<home>]      installed files vs MANIFEST.json (default ~/.claude or ZAC_WORDS_HOME)
//   node scripts/zac-words-parity.mjs --write --from [<home>]   copy the installed files in and rewrite MANIFEST.json (commit both)
//   --json prints the result as JSON.
//
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import { isMainModule } from './is-main-module.mjs';
import { makeVendorPackage } from './claude-vendor-parity.mjs';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. */
const FILES = [
  { path: 'hooks/zac-words-gate.cjs', role: 'pretooluse-hook' },
  { path: 'scripts/zac-words-lib.cjs', role: 'script' },
  { path: 'scripts/zac-words.mjs', role: 'cli' },
  { path: 'scripts/spec-brief.mjs', role: 'cli', note: 'changed by this rule: save needs --where or --unverified' },
  { path: 'scripts/lib/spec-brief-lib.cjs', role: 'script', note: 'changed by this rule: checkBrief reads the zac-words receipt' },
  { path: 'scripts/tests/zac-words.test.mjs', role: 'test', note: 'install-side test: needs settings.json, the agent briefs and the real ~/.claude layout' },
  { path: 'scripts/tests/spec-brief.test.mjs', role: 'test', note: 'install-side test: needs the real ~/.claude layout' },
  { path: 'skills/zac-words/SKILL.md', role: 'skill' }
];

const pkg = makeVendorPackage({ id: 'zac-words', dirName: 'claude-zac-words', schema: 'playbook.zac-words-vendor.v1', homeEnv: 'ZAC_WORDS_PARITY_HOME', files: FILES });
export const { VENDOR_DIR, MANIFEST_SCHEMA, MANIFEST_FILE, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli } = pkg;
export { FILES };

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
