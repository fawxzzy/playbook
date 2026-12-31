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
} from '../../scripts/design-round-parity.mjs';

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
  assert.equal(manifest.schema, 'playbook.design-round-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the skill, the round lint, the signature lib, both hooks, the tests and its page', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of [
    'skills/design-round/SKILL.md',
    'scripts/design-round-lint.mjs',
    'scripts/lib/structure-signature.mjs',
    'scripts/options-page-lint.mjs',
    'hooks/design-round-merge-guard.cjs',
    'hooks/picks-publish-gate.cjs',
    'scripts/tests/design-round-structure.test.mjs',
    'scripts/tests/design-round-lint.test.mjs',
    'scripts/tests/picks-publish-gate.test.mjs'
  ]) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'DESIGN_ROUND.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'playbook-notes', '2026-12-30-design-round-options-differ-only-in-color.md')));
});

test('the skill states the rule the gate enforces: structure not colour, one link, nothing merges before the pick', () => {
  const skill = fs.readFileSync(path.join(VENDOR_DIR, 'skills', 'design-round', 'SKILL.md'), 'utf8');
  assert.match(skill, /layout, menus, HUD and screen structure/);
  assert.match(skill, /ONE comparison link/);
  assert.match(skill, /Nothing merged before Zac's pick|NOTHING merges before Zac's pick|Nothing merged before my pick/i);
  assert.match(skill, /Gaps \(UNVERIFIED by design\)/);
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('design-round-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const hook = path.join(copy, 'hooks', 'design-round-merge-guard.cjs');
    fs.appendFileSync(hook, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(hook, fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'design-round-merge-guard.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'design-round-lint.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/design-round-lint.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'hooks', 'extra.cjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited gate', () => {
  const dir = tmp('design-round-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'hooks', 'picks-publish-gate.cjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:hooks/picks-publish-gate.cjs']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const io = { out: (s) => out.push(s), err: () => {} };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /design-round-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('design-round-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'design-round-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED hooks: laid out as an install, run as an install runs them (red without the receipt / pick, green with) -----------------
const install = () => {
  const home = tmp('design-round-install-');
  for (const entry of readManifest().files) {
    if (entry.role === 'test' || entry.role === 'test-fixture') continue;
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(VENDOR_DIR, rel(entry.path)), target);
  }
  fs.mkdirSync(path.join(home, '.claude', 'state'), { recursive: true });
  return home;
};
const writeReceipts = (home, rounds) => fs.writeFileSync(path.join(home, '.claude', 'state', 'design-round-receipts.json'), JSON.stringify({ rounds }));
const decision = (r) => {
  const out = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
  return { decision: out.permissionDecision || 'allow', reason: out.permissionDecisionReason || '' };
};
const guard = (home, command, env = {}) =>
  decision(spawnSync(process.execPath, [path.join(home, 'hooks', 'design-round-merge-guard.cjs')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: os.tmpdir() }),
    encoding: 'utf8',
    env: { ...process.env, DESIGN_ROUND_HOME: home, ...env }
  }));
const publish = (home, file, env = {}) =>
  decision(spawnSync(process.execPath, [path.join(home, 'hooks', 'picks-publish-gate.cjs')], {
    input: JSON.stringify({ tool_name: 'Artifact', tool_input: { file_path: file } }),
    encoding: 'utf8',
    env: { ...process.env, PICKS_GATE_HOME: home, ...env }
  }));
const options = { A: { pr: { repo: 'fawxzzy/web', n: 285 }, branch: 'claude/looks-a' }, B: { pr: null, branch: 'claude/looks-b' } };

test('REPLAY merge guard (vendored): nothing merges before the pick, then only the picked option; kill switch and fail-open', () => {
  const home = install();
  try {
    writeReceipts(home, { r: { roundId: 'r', pass: true, pick: null, options } });
    assert.equal(guard(home, 'gh pr merge 285 --repo fawxzzy/web --squash').decision, 'deny');
    assert.match(guard(home, 'git merge origin/claude/looks-b').reason, /no pick recorded yet/);
    assert.equal(guard(home, 'gh pr merge 285 --repo fawxzzy/mazer').decision, 'allow', 'same number in another repo');
    assert.equal(guard(home, 'git merge claude/unrelated').decision, 'allow');
    assert.equal(guard(home, 'gh pr merge 285 --repo fawxzzy/web', { DESIGN_ROUND_MERGE_GUARD: 'off' }).decision, 'allow');
    writeReceipts(home, { r: { roundId: 'r', pass: true, pick: { option: 'B', words: 'B it is' }, options } });
    assert.equal(guard(home, 'git merge claude/looks-b').decision, 'allow', 'picked option merges');
    assert.match(guard(home, 'gh pr merge 285 --repo fawxzzy/web').reason, /Zac picked B, not A/);
    const bad = spawnSync(process.execPath, [path.join(home, 'hooks', 'design-round-merge-guard.cjs')], { input: 'not json{{', encoding: 'utf8' });
    assert.equal(bad.status, 0);
    assert.equal(bad.stdout, '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY publish gate (vendored): a design-round page needs a passing structure receipt; exempt, kill switch', () => {
  const home = install();
  try {
    const page = path.join(home, 'summary.html');
    fs.writeFileSync(page, '<!doctype html><meta name="design-round" content="web-r5"><title>x</title><p>comparison</p>');
    writeReceipts(home, {});
    const noReceipt = publish(home, page);
    assert.equal(noReceipt.decision, 'deny');
    assert.match(noReceipt.reason, /no structure receipt/);
    writeReceipts(home, { 'web-r5': { roundId: 'web-r5', pass: false, fails: 2, unverified: 0, checkedAt: '2026-12-30T00:00:00Z' } });
    assert.match(publish(home, page).reason, /FAILED the structure check/);
    writeReceipts(home, { 'web-r5': { roundId: 'web-r5', pass: true, fails: 0, unverified: 0, checkedAt: '2026-12-30T00:00:00Z' } });
    assert.equal(publish(home, page).decision, 'allow');
    writeReceipts(home, {});
    assert.equal(publish(home, page, { DESIGN_ROUND_GATE: 'off' }).decision, 'allow');
    const exempt = path.join(home, 'how-to.html');
    fs.writeFileSync(exempt, '<!doctype html><meta name="design-round" content="exempt: a how-to page, not a comparison"><title>x</title>');
    assert.equal(publish(home, exempt).decision, 'allow');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
