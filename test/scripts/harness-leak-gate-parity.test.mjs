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
} from '../../scripts/harness-leak-gate-parity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rel = (p) => p.split('/').join(path.sep);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });

test('vendored copy matches MANIFEST.json byte for byte (sha256, size, no extra files)', () => {
  const result = checkVendored();
  assert.deepEqual(result.problems, []);
  assert.equal(result.checked, FILES.length);
});

test('manifest lists exactly the files the parity script knows, each with a real sha256', () => {
  const manifest = readManifest();
  assert.equal(manifest.schema, 'playbook.harness-leak-gate-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the gate, its install-side test, the skill, all four fixture sites and the rule page', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of ['scripts/harness-leak-gate.mjs', 'scripts/tests/harness-leak-gate.test.mjs', 'skills/harness-leak-gate/SKILL.md']) assert.ok(paths.has(required), required);
  for (const site of ['clean', 'leaky', 'poisoned', 'newplayer-test-level']) {
    assert.ok(paths.has(`scripts/tests/fixtures/harness-leak-gate/${site}/config.json`), `${site} config`);
    assert.ok(paths.has(`scripts/tests/fixtures/harness-leak-gate/${site}/dist/index.html`), `${site} index`);
  }
  assert.ok(fs.existsSync(path.join(root, 'docs', 'HARNESS_LEAK_GATE.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('hlg-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const gate = path.join(copy, 'scripts', 'harness-leak-gate.mjs');
    fs.appendFileSync(gate, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(gate, fs.readFileSync(path.join(VENDOR_DIR, 'scripts', 'harness-leak-gate.mjs')));
    fs.rmSync(path.join(copy, 'scripts', 'tests', 'fixtures', 'harness-leak-gate', 'leaky', 'config.json'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/tests/fixtures/harness-leak-gate/leaky/config.json']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'scripts', 'extra.mjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
    fs.rmSync(path.join(copy, 'scripts', 'extra.mjs'));
    const skill = path.join(copy, 'skills', 'harness-leak-gate', 'SKILL.md');
    fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace(/\n/g, '\r\n'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift'], 'CRLF conversion is a byte change too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited gate or a missing file', () => {
  const dir = tmp('hlg-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'scripts', 'harness-leak-gate.mjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:scripts/harness-leak-gate.mjs']);
    fs.rmSync(path.join(home, 'skills', 'harness-leak-gate', 'SKILL.md'));
    assert.ok(checkInstalled(home).problems.some((p) => p.kind === 'missing' && p.path === 'skills/harness-leak-gate/SKILL.md'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const err = [];
  const io = { out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /harness-leak-gate-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('hlg-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'harness-leak-gate-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED copy: laid out as an install, STATIC check only (no browser in repo CI) ----------------------------------------
const install = () => {
  const home = tmp('hlg-install-');
  for (const entry of readManifest().files) {
    if (entry.role === 'test') continue;
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(VENDOR_DIR, rel(entry.path)), target);
  }
  return home;
};
const site = (home, name) => path.join(home, 'scripts', 'tests', 'fixtures', 'harness-leak-gate', name);
const gate = (home, args) => spawnSync(process.execPath, [path.join(home, 'scripts', 'harness-leak-gate.mjs'), ...args], { encoding: 'utf8' });
const staticRun = (home, name, extra = []) => gate(home, ['--config', path.join(site(home, name), 'config.json'), '--only', 'static', ...extra]);

test('static gate (vendored copy): RED on the leaking site, naming the param, the key, the hooks and the harness module', () => {
  const home = install();
  try {
    const run = staticRun(home, 'leaky');
    assert.equal(run.status, 2, run.stdout + run.stderr);
    for (const needle of [
      /^FAIL static testmode-param/m,
      /^FAIL static test-level-key/m,
      /^FAIL static test-hook/m,
      /^FAIL static hook __FIXTURE_QA__/m,
      /testHarness\//,
      /harness-leak-gate: FAIL app=fixture-leaky/
    ]) assert.match(run.stdout, needle);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('static gate (vendored copy): GREEN on the clean site (exit 0, only OK lines)', () => {
  const home = install();
  try {
    const run = staticRun(home, 'clean');
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /harness-leak-gate: OK app=fixture-clean/);
    assert.doesNotMatch(run.stdout, /^(FAIL|UNKNOWN)/m);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('static gate is blind to the run-time-built key on purpose: the poisoned and new-player sites pass statically (only the launch check, installed side, turns them red)', () => {
  const home = install();
  try {
    for (const name of ['poisoned', 'newplayer-test-level']) {
      const run = staticRun(home, name);
      assert.equal(run.status, 0, `${name}: ${run.stdout}${run.stderr}`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a clean site turns red when a harness hook is added to its built file (red-without / green-with on the same dist)', () => {
  const home = install();
  try {
    const dist = path.join(site(home, 'clean'), 'dist');
    assert.equal(staticRun(home, 'clean').status, 0);
    fs.appendFileSync(path.join(dist, 'app.js'), '\nwindow.__SHOP_E2E_HARNESS__ = { openLevel: 9 };\n');
    const red = staticRun(home, 'clean');
    assert.equal(red.status, 2, red.stdout);
    assert.match(red.stdout, /^FAIL static hook __SHOP_E2E_HARNESS__/m);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('bad input and unknowns never read as a pass: missing config exit 1, missing dist exit 1, empty dist exit 3, no launch section on --only launch exit 3', () => {
  const home = install();
  try {
    assert.equal(gate(home, ['--config', path.join(home, 'nope.json')]).status, 1);
    const clean = path.join(site(home, 'clean'), 'config.json');
    assert.equal(gate(home, ['--config', clean, '--dist', path.join(home, 'no-such-dist'), '--only', 'static']).status, 1);
    const empty = path.join(home, 'empty-dist');
    fs.mkdirSync(empty);
    const unknown = gate(home, ['--config', clean, '--dist', empty, '--only', 'static']);
    assert.equal(unknown.status, 3, unknown.stdout);
    assert.match(unknown.stdout, /^UNKNOWN/m);
    const cfg = JSON.parse(fs.readFileSync(clean, 'utf8'));
    delete cfg.launch;
    cfg.dist = path.join(site(home, 'clean'), 'dist');
    const noLaunch = path.join(home, 'no-launch.json');
    fs.writeFileSync(noLaunch, JSON.stringify(cfg));
    assert.equal(gate(home, ['--config', noLaunch, '--only', 'launch']).status, 3);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('an allowedInProd marker without a written why is refused as bad input (exit 1), not accepted', () => {
  const home = install();
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(site(home, 'clean'), 'config.json'), 'utf8'));
    cfg.dist = path.join(site(home, 'clean'), 'dist');
    cfg.static.markers[0].allowedInProd = true;
    delete cfg.static.markers[0].why;
    const file = path.join(home, 'allowed.json');
    fs.writeFileSync(file, JSON.stringify(cfg));
    assert.equal(gate(home, ['--config', file, '--only', 'static']).status, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the rule page documents the checks, the exit codes, adoption, the fixtures and what is not proven', () => {
  const page = fs.readFileSync(path.join(root, 'docs', 'HARNESS_LEAK_GATE.md'), 'utf8');
  for (const needle of ['harness-leak-gate.mjs', 'new player must land on Home', 'STATIC', 'FIRST LAUNCH', 'alsoAccept', 'UNKNOWN', 'poisoned', 'newplayer-test-level', 'What it cannot prove', 'harness-leak-gate-parity.mjs']) assert.ok(page.includes(needle), needle);
});
