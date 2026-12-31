import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FILES,
  MANIFEST_FILE,
  VENDOR_DIR,
  checkInstalled,
  checkVendored,
  readManifest,
  runCli
} from '../../scripts/brand-kit-parity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rel = (p) => p.split('/').join(path.sep);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

test('vendored copy matches MANIFEST.json byte for byte (sha256, size, no extra files)', () => {
  const result = checkVendored();
  assert.deepEqual(result.problems, []);
  assert.equal(result.checked, FILES.length);
});

test('manifest lists exactly the files the parity script knows, each with a real sha256', () => {
  const manifest = readManifest();
  assert.equal(manifest.schema, 'playbook.brand-kit-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the check, its test, the skill, and the page and lesson exist', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of ['scripts/brand-kit-check.mjs', 'scripts/tests/brand-kit-check.test.mjs', 'skills/brand-kit/SKILL.md']) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'BRAND_KIT.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'playbook-notes', '2026-12-30-one-brand-kit-shared-tokens-fonts-icons-themes.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('brand-kit-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const check = path.join(copy, 'scripts', 'brand-kit-check.mjs');
    fs.appendFileSync(check, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(check, fs.readFileSync(path.join(VENDOR_DIR, 'scripts', 'brand-kit-check.mjs')));
    fs.rmSync(path.join(copy, 'skills', 'brand-kit', 'SKILL.md'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:skills/brand-kit/SKILL.md']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'scripts', 'extra.mjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
    fs.rmSync(path.join(copy, 'scripts', 'extra.mjs'));
    const skill = path.join(copy, 'skills', 'brand-kit', 'SKILL.md');
    fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace(/\n/g, '\r\n'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift'], 'CRLF conversion is a byte change too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited check or a missing file', () => {
  const dir = tmp('brand-kit-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'scripts', 'brand-kit-check.mjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:scripts/brand-kit-check.mjs']);
    fs.rmSync(path.join(home, 'skills', 'brand-kit', 'SKILL.md'));
    assert.ok(checkInstalled(home).problems.some((p) => p.kind === 'missing' && p.path === 'skills/brand-kit/SKILL.md'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const err = [];
  const io = { out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /brand-kit-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('brand-kit-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'brand-kit-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- the VENDORED check, run as an install runs it: red on an app that hard-codes kit values, green on one that pulls ------------------------
const checkScript = path.join(VENDOR_DIR, 'scripts', 'brand-kit-check.mjs');
const runCheck = (app, kit) => spawnSync(process.execPath, [checkScript, app, '--kit', kit, '--json'], { encoding: 'utf8' });
const makeKit = (dir) => {
  write(path.join(dir, 'package.json'), '{"name":"@fawxzzy/app-kit","version":"0.0.0-fixture"}\n');
  write(path.join(dir, 'src', 'theme', 'tokens.css'), ':root {\n  --fx-canvas: 10 10 12;\n  --fx-accent: 179 237 55;\n  --fx-font-sans: "Fixture Sans", ui-sans-serif, system-ui;\n}\n');
  return dir;
};
const GREEN = {
  'src/main.tsx': 'import "@fawxzzy/app-kit/theme/tokens.css";\nimport "./app.css";\nexport const ok = 1;\n',
  'src/app.css': '.card { background: rgb(var(--fx-canvas)); color: rgb(var(--fx-accent)); font-family: var(--fx-font-sans); }\n'
};
const RED = {
  'src/main.tsx': 'import "@fawxzzy/app-kit/theme/tokens.css";\nimport "./app.css";\nexport const ok = 1;\n',
  'src/app.css': '.card { background: #0a0a0c; color: #b3ed37; font-family: "Fixture Sans", sans-serif; }\n'
};
const makeApp = (dir, files) => {
  write(path.join(dir, 'package.json'), '{"name":"fixture-app","dependencies":{"@fawxzzy/app-kit":"github:fawxzzy/fawxzzy-app-kit#v0.0.0"}}\n');
  for (const [name, text] of Object.entries(files)) write(path.join(dir, rel(name)), text);
  return dir;
};

test('GATE FIRES (vendored check): an app that hard-codes a kit colour and a kit font family fails with exit 2 and the stable rule names', () => {
  const dir = tmp('brand-kit-red-');
  try {
    const kit = makeKit(path.join(dir, 'kit'));
    const run = runCheck(makeApp(path.join(dir, 'app'), RED), kit);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    const report = JSON.parse(run.stdout);
    assert.equal(report.schema, 'brand-kit-check.v1');
    assert.equal(report.ok, false);
    const rules = new Set(report.findings.filter((f) => f.severity === 'FAIL').map((f) => f.rule));
    assert.ok(rules.has('color-hardcoded'), [...rules].join());
    assert.ok(rules.has('font-hardcoded'), [...rules].join());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GATE STAYS GREEN (vendored check): the same app that pulls tokens and fonts from the kit passes with exit 0', () => {
  const dir = tmp('brand-kit-green-');
  try {
    const kit = makeKit(path.join(dir, 'kit'));
    const run = runCheck(makeApp(path.join(dir, 'app'), GREEN), kit);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(JSON.parse(run.stdout).ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GATE: a wrong --kit path is bad input (exit 1), never a pass', () => {
  const dir = tmp('brand-kit-bad-');
  try {
    const app = makeApp(path.join(dir, 'app'), GREEN);
    fs.mkdirSync(path.join(dir, 'emptykit'));
    assert.equal(runCheck(app, path.join(dir, 'emptykit')).status, 1);
    assert.equal(runCheck(app, path.join(dir, 'missing')).status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the whole vendored install-side suite (red fixture per rule, green fixture, mutant, no-write) passes when run from the package', () => {
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT; // a nested node --test must report on its own, not as a subtest of this run
  const run = spawnSync(process.execPath, ['--test', path.join(VENDOR_DIR, 'scripts', 'tests', 'brand-kit-check.test.mjs')], { encoding: 'utf8', env: childEnv });
  assert.equal(run.status, 0, run.stdout.slice(-1500) + run.stderr);
  assert.match(run.stdout, /# fail 0/);
});

test('the rule page documents the check, the owners, what exists today and the open decisions', () => {
  const page = fs.readFileSync(path.join(root, 'docs', 'BRAND_KIT.md'), 'utf8');
  for (const needle of ['brand-kit-check.mjs', 'color-hardcoded', 'font-hardcoded', 'icon-copied', 'G44', 'fawxzzy-app-kit', 'Not covered yet', 'UNMERGED', 'D3']) assert.ok(page.includes(needle), needle);
});