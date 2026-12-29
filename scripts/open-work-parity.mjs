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
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './is-main-module.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const VENDOR_DIR = path.resolve(here, '..', 'integrations', 'claude-open-work');
export const MANIFEST_SCHEMA = 'playbook.open-work-vendor.v1';
export const MANIFEST_FILE = 'MANIFEST.json';

/** Installed-relative path -> role. The vendored copy keeps the same relative layout. `machineLocal` files carry one install-specific
 *  path constant (the wake mod's HOME), so the installed check only requires them to exist. */
export const FILES = [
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

export const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const rel = (p) => p.split('/').join(path.sep);

export const defaultHome = () => process.env.OPEN_WORK_HOME || path.join(os.homedir(), '.claude');

export const readManifest = (vendorDir = VENDOR_DIR) => {
  const file = path.join(vendorDir, MANIFEST_FILE);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`open-work-parity: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || parsed.schema !== MANIFEST_SCHEMA || !Array.isArray(parsed.files)) {
    throw new Error(`open-work-parity: ${file} is not a ${MANIFEST_SCHEMA} manifest`);
  }
  return parsed;
};

/** Every file under dir, as `a/b/c` relative paths, MANIFEST.json excluded. */
const listFiles = (dir, base = dir) => {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.filter((name) => name !== MANIFEST_FILE).sort();
};

/** Vendored directory vs manifest: missing, drifted (sha256 or size differs) and extra (untracked) files. */
export const checkVendored = (vendorDir = VENDOR_DIR) => {
  const manifest = readManifest(vendorDir);
  const problems = [];
  for (const entry of manifest.files) {
    const file = path.join(vendorDir, rel(entry.path));
    if (!fs.existsSync(file)) { problems.push({ kind: 'missing', path: entry.path }); continue; }
    const bytes = fs.readFileSync(file);
    const actual = sha256(bytes);
    if (actual !== entry.sha256) problems.push({ kind: 'drift', path: entry.path, expected: entry.sha256, actual });
    else if (bytes.length !== entry.bytes) problems.push({ kind: 'size', path: entry.path, expected: entry.bytes, actual: bytes.length });
  }
  const known = new Set(manifest.files.map((entry) => entry.path));
  for (const name of fs.existsSync(vendorDir) ? listFiles(vendorDir) : []) if (!known.has(name)) problems.push({ kind: 'extra', path: name });
  return { ok: problems.length === 0, checked: manifest.files.length, problems };
};

/** Installed home vs manifest. `skipped` when the home has none of the files (CI, a fresh machine). */
export const checkInstalled = (home = defaultHome(), vendorDir = VENDOR_DIR) => {
  const manifest = readManifest(vendorDir);
  const present = manifest.files.filter((entry) => fs.existsSync(path.join(home, rel(entry.path))));
  if (present.length === 0) return { ok: true, skipped: true, home, checked: 0, problems: [] };
  const problems = [];
  for (const entry of manifest.files) {
    const file = path.join(home, rel(entry.path));
    if (!fs.existsSync(file)) { problems.push({ kind: 'missing', path: entry.path }); continue; }
    if (entry.machineLocal) continue;
    const actual = sha256(fs.readFileSync(file));
    if (actual !== entry.sha256) problems.push({ kind: 'drift', path: entry.path, expected: entry.sha256, actual });
  }
  return { ok: problems.length === 0, skipped: false, home, checked: manifest.files.length, problems };
};

/** Copy the installed files into the vendored dir and rewrite the manifest. */
export const writeFromInstalled = (home = defaultHome(), vendorDir = VENDOR_DIR) => {
  const files = [];
  for (const spec of FILES) {
    const source = path.join(home, rel(spec.path));
    if (!fs.existsSync(source)) throw new Error(`open-work-parity: installed file missing: ${source}`);
    const bytes = fs.readFileSync(source);
    const target = path.join(vendorDir, rel(spec.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    const entry = { path: spec.path, role: spec.role, sha256: sha256(bytes), bytes: bytes.length };
    if (spec.machineLocal) entry.machineLocal = true;
    if (spec.note) entry.note = spec.note;
    files.push(entry);
  }
  const manifest = { schema: MANIFEST_SCHEMA, source: '~/.claude (installed side is the source of truth)', files };
  fs.writeFileSync(path.join(vendorDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
};

const describe = (problem) => {
  if (problem.kind === 'drift') return `DRIFT   ${problem.path}  expected ${problem.expected.slice(0, 12)}  actual ${problem.actual.slice(0, 12)}`;
  if (problem.kind === 'size') return `SIZE    ${problem.path}  expected ${problem.expected} bytes, actual ${problem.actual}`;
  if (problem.kind === 'extra') return `EXTRA   ${problem.path}  (not in MANIFEST.json)`;
  return `MISSING ${problem.path}`;
};

export const runCli = (argv, io = { out: (s) => process.stdout.write(`${s}\n`), err: (s) => process.stderr.write(`${s}\n`) }) => {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const json = flags.has('--json');
  const homeArg = positional[0];
  try {
    if (flags.has('--write')) {
      if (!flags.has('--from')) { io.err('open-work-parity: --write needs --from [<home>]'); return 2; }
      const manifest = writeFromInstalled(homeArg || defaultHome());
      io.out(json ? JSON.stringify({ ok: true, wrote: manifest.files.length }) : `open-work-parity: wrote ${manifest.files.length} file(s) and ${MANIFEST_FILE}`);
      return 0;
    }
    const result = flags.has('--installed') ? checkInstalled(homeArg || defaultHome()) : checkVendored();
    const label = flags.has('--installed') ? 'installed' : 'vendored';
    if (json) io.out(JSON.stringify(result));
    else if (result.skipped) io.out(`open-work-parity: SKIP (no installed files under ${result.home})`);
    else {
      for (const problem of result.problems) io.out(describe(problem));
      io.out(result.ok ? `open-work-parity: ${label} PASS (${result.checked} file(s) match the manifest)` : `open-work-parity: ${label} FAIL (${result.problems.length} problem(s))`);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 2;
  }
};

if (isMainModule(import.meta.url)) process.exit(runCli(process.argv.slice(2)));
