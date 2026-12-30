// Shared core of the vendored `~/.claude` packages (integrations/claude-*): the vendored copy must stay byte-identical to the files
// installed under ~/.claude and to the package's MANIFEST.json (sha256 + size per file). One factory, one thin CLI wrapper per
// package (scripts/open-work-parity.mjs, scripts/session-post-parity.mjs), so a new package adds a file list, not a copy of this code.
//
// Wrapper CLI contract (flags are the same for every package):
//   [--check]                      vendored copy vs MANIFEST.json (what CI runs)
//   --installed [<home>]           installed files vs MANIFEST.json (default ~/.claude, or the package's home env var)
//   --write --from [<home>]        copy the installed files in and rewrite MANIFEST.json (after the installed side changed on purpose)
//   --json                         print the result as JSON
// Exit: 0 pass (or SKIP when the installed home is absent), 1 drift or missing file, 2 usage or manifest error.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST_FILE = 'MANIFEST.json';
export const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const rel = (p) => p.split('/').join(path.sep);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

const describeProblem = (problem) => {
  if (problem.kind === 'drift') return `DRIFT   ${problem.path}  expected ${problem.expected.slice(0, 12)}  actual ${problem.actual.slice(0, 12)}`;
  if (problem.kind === 'size') return `SIZE    ${problem.path}  expected ${problem.expected} bytes, actual ${problem.actual}`;
  if (problem.kind === 'extra') return `EXTRA   ${problem.path}  (not in MANIFEST.json)`;
  return `MISSING ${problem.path}`;
};

/**
 * @param {{id: string, dirName: string, schema: string, homeEnv: string, source?: string,
 *          files: Array<{path: string, role: string, machineLocal?: boolean, note?: string}>}} spec
 *   id        short name used in messages and the CLI prefix, e.g. `open-work` -> `open-work-parity: ...`
 *   dirName   folder under integrations/, e.g. `claude-open-work`
 *   files     installed-relative path -> role; the vendored copy keeps the same layout. `machineLocal` files carry one
 *             install-specific path constant, so the installed check only requires them to exist.
 */
export const makeVendorPackage = (spec) => {
  const label = `${spec.id}-parity`;
  const VENDOR_DIR = path.join(repoRoot, 'integrations', spec.dirName);
  const FILES = spec.files;
  const defaultHome = () => process.env[spec.homeEnv] || path.join(os.homedir(), '.claude');

  const readManifest = (vendorDir = VENDOR_DIR) => {
    const file = path.join(vendorDir, MANIFEST_FILE);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new Error(`${label}: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!parsed || parsed.schema !== spec.schema || !Array.isArray(parsed.files)) throw new Error(`${label}: ${file} is not a ${spec.schema} manifest`);
    return parsed;
  };

  /** Vendored directory vs manifest: missing, drifted (sha256 or size differs) and extra (untracked) files. */
  const checkVendored = (vendorDir = VENDOR_DIR) => {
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
  const checkInstalled = (home = defaultHome(), vendorDir = VENDOR_DIR) => {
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
  const writeFromInstalled = (home = defaultHome(), vendorDir = VENDOR_DIR) => {
    const files = [];
    for (const item of FILES) {
      const source = path.join(home, rel(item.path));
      if (!fs.existsSync(source)) throw new Error(`${label}: installed file missing: ${source}`);
      const bytes = fs.readFileSync(source);
      const target = path.join(vendorDir, rel(item.path));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
      const entry = { path: item.path, role: item.role, sha256: sha256(bytes), bytes: bytes.length };
      if (item.machineLocal) entry.machineLocal = true;
      if (item.note) entry.note = item.note;
      files.push(entry);
    }
    const manifest = { schema: spec.schema, source: spec.source || '~/.claude (installed side is the source of truth)', files };
    fs.writeFileSync(path.join(vendorDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  };

  const runCli = (argv, io = { out: (s) => process.stdout.write(`${s}\n`), err: (s) => process.stderr.write(`${s}\n`) }) => {
    const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
    const positional = argv.filter((arg) => !arg.startsWith('--'));
    const json = flags.has('--json');
    const homeArg = positional[0];
    try {
      if (flags.has('--write')) {
        if (!flags.has('--from')) { io.err(`${label}: --write needs --from [<home>]`); return 2; }
        const manifest = writeFromInstalled(homeArg || defaultHome());
        io.out(json ? JSON.stringify({ ok: true, wrote: manifest.files.length }) : `${label}: wrote ${manifest.files.length} file(s) and ${MANIFEST_FILE}`);
        return 0;
      }
      const result = flags.has('--installed') ? checkInstalled(homeArg || defaultHome()) : checkVendored();
      const which = flags.has('--installed') ? 'installed' : 'vendored';
      if (json) io.out(JSON.stringify(result));
      else if (result.skipped) io.out(`${label}: SKIP (no installed files under ${result.home})`);
      else {
        for (const problem of result.problems) io.out(describeProblem(problem));
        io.out(result.ok ? `${label}: ${which} PASS (${result.checked} file(s) match the manifest)` : `${label}: ${which} FAIL (${result.problems.length} problem(s))`);
      }
      return result.ok ? 0 : 1;
    } catch (error) {
      io.err(error instanceof Error ? error.message : String(error));
      return 2;
    }
  };

  return { VENDOR_DIR, MANIFEST_SCHEMA: spec.schema, MANIFEST_FILE, FILES, sha256, defaultHome, readManifest, checkVendored, checkInstalled, writeFromInstalled, runCli };
};
