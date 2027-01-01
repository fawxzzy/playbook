import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  FILES,
  MANIFEST_FILE,
  VENDOR_DIR,
  checkInstalled,
  checkVendored,
  readManifest,
  runCli
} from '../../scripts/phone-preview-gate-parity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });

test('vendored copy matches MANIFEST.json byte for byte (sha256, size, no extra files)', () => {
  const result = checkVendored();
  assert.deepEqual(result.problems, []);
  assert.equal(result.checked, FILES.length);
});

test('manifest lists exactly the files the parity script knows, each with a real sha256', () => {
  const manifest = readManifest();
  assert.equal(manifest.schema, 'playbook.phone-preview-gate-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the capture CLI, the receipt lib, the changed files (preview-link, options-link, link-check, stop-wrap), the install-side tests, eight fixture pages and its page', () => {
  const entries = readManifest().files;
  const paths = new Set(entries.map((entry) => entry.path));
  for (const required of ['scripts/phone-preview-gate.mjs', 'scripts/lib/phone-preview-lib.cjs', 'scripts/preview-link.mjs', 'hooks/stop-wrap.cjs', 'scripts/tests/phone-preview-gate.test.mjs', 'scripts/options-link.mjs', 'scripts/lib/link-check.mjs', 'scripts/tests/phone-preview-gaps.test.mjs']) assert.ok(paths.has(required), required);
  assert.equal(entries.filter((entry) => entry.role === 'fixture').length, 8);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'PHONE_PREVIEW_GATE.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'playbook-notes', '2026-12-30-phone-preview-stuck-loading-on-iphone.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('phone-preview-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const lib = path.join(copy, 'scripts', 'lib', 'phone-preview-lib.cjs');
    fs.appendFileSync(lib, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(lib, fs.readFileSync(path.join(VENDOR_DIR, 'scripts', 'lib', 'phone-preview-lib.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'phone-preview-gate.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/phone-preview-gate.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'scripts', 'extra.mjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
    fs.rmSync(path.join(copy, 'scripts', 'extra.mjs'));
    const fixture = path.join(copy, 'scripts', 'tests', 'fixtures', 'phone-preview', 'stuck.html');
    fs.writeFileSync(fixture, fs.readFileSync(fixture, 'utf8').replace(/\n/g, '\r\n'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift'], 'CRLF conversion is a byte change too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited lib or a missing file', () => {
  const dir = tmp('phone-preview-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'scripts', 'lib', 'phone-preview-lib.cjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:scripts/lib/phone-preview-lib.cjs']);
    fs.rmSync(path.join(home, 'hooks', 'stop-wrap.cjs'));
    assert.ok(checkInstalled(home).problems.some((p) => p.kind === 'missing' && p.path === 'hooks/stop-wrap.cjs'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const err = [];
  const io = { out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /phone-preview-gate-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('phone-preview-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'phone-preview-gate-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED receipt lib (pure: no browser needed), run against synthetic receipts ----------------------------------------
const lib = () => createRequire(import.meta.url)(path.join(VENDOR_DIR, 'scripts', 'lib', 'phone-preview-lib.cjs'));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** A passing receipt whose four cells point at real screenshot files in `dir`. */
const receipt = (dir, patch = {}) => {
  const { MATRIX } = lib();
  const cells = MATRIX.map((m) => {
    const shot = path.join(dir, `${m.id}.png`);
    fs.writeFileSync(shot, `png ${m.id}`);
    return { id: m.id, engine: m.engine, width: m.width, height: m.height, dpr: m.dpr, ok: true, why: '', readyMs: 800, consoleErrors: [], shot, shotSha: sha(fs.readFileSync(shot)), markerSeen: true };
  });
  const at = new Date().toISOString();
  return { schema: 'phone-preview.v1', id: 'r1', at, url: 'https://x.example/p', deliver: 'https://x.example/p', marker: 'preview-abc12345', heavy: false, boundMs: 20000, status: 'pass', cells, looked: { at, observed: 'Home screen shown at 390 and 320 wide on WebKit and Chromium, no spinner, buttons visible.', shots: cells.map((c) => c.shotSha) }, phoneRow: null, ...patch };
};

test('receipt lib (vendored): a looked, in-bound, four-cell receipt passes; each missing piece refuses with a reason', () => {
  const dir = tmp('phone-preview-receipt-');
  try {
    const { evaluate } = lib();
    const good = receipt(dir);
    assert.equal(evaluate(good, { url: good.url, marker: good.marker }).ok, true);
    const unlooked = receipt(dir, { looked: null });
    assert.match(evaluate(unlooked, { url: unlooked.url }).why.join(' '), /nobody has looked/);
    const stuck = receipt(dir);
    stuck.cells[2] = { ...stuck.cells[2], ok: false, why: 'still loading at the bound' };
    assert.match(evaluate(stuck, { url: stuck.url }).why.join(' '), /chromium-390: still loading at the bound/);
    const threeCells = receipt(dir);
    threeCells.cells.pop();
    assert.match(evaluate(threeCells, { url: threeCells.url }).why.join(' '), /missing chromium cell at 320px wide/);
    const wrongBuild = receipt(dir);
    assert.match(evaluate(wrongBuild, { url: wrongBuild.url, marker: 'preview-zzzzzzzz' }).why.join(' '), /receipt is for marker preview-abc12345/);
    const old = receipt(dir);
    assert.match(evaluate(old, { url: old.url, now: Date.now() + 48 * 3600 * 1000 }).why.join(' '), /h old/);
    const tampered = receipt(dir);
    fs.writeFileSync(tampered.cells[0].shot, 'changed after the capture');
    assert.match(evaluate(tampered, { url: tampered.url }).why.join(' '), /screenshot changed after the capture/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('receipt lib (vendored): a heavy 3D page is EMULATED ONLY and is refused without a Phone Checks row; the kill switch is explicit', () => {
  const dir = tmp('phone-preview-heavy-');
  const saved = process.env.PHONE_PREVIEW_GATE;
  const savedHome = process.env.PHONE_PREVIEW_HOME;
  try {
    const { evaluate, gateFor } = lib();
    const heavy = receipt(dir, { heavy: true });
    const refused = evaluate(heavy, { url: heavy.url });
    assert.equal(refused.ok, false);
    assert.match(refused.why.join(' '), /heavy page/);
    assert.equal(refused.emulatedOnly, true);
    process.env.PHONE_PREVIEW_HOME = dir; // no receipts under here
    delete process.env.PHONE_PREVIEW_GATE;
    const none = gateFor({ url: 'https://x.example/none' });
    assert.equal(none.ok, false, 'no receipt = no link');
    assert.match(none.why, /no phone-size\/phone-browser receipt/);
    process.env.PHONE_PREVIEW_GATE = 'off';
    assert.equal(gateFor({ url: 'https://x.example/none' }).off, true);
  } finally {
    if (saved === undefined) delete process.env.PHONE_PREVIEW_GATE; else process.env.PHONE_PREVIEW_GATE = saved;
    if (savedHome === undefined) delete process.env.PHONE_PREVIEW_HOME; else process.env.PHONE_PREVIEW_HOME = savedHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the rule page documents the commands, the matrix, the heavy-page rule and what is not proven', () => {
  const page = fs.readFileSync(path.join(root, 'docs', 'PHONE_PREVIEW_GATE.md'), 'utf8');
  for (const needle of ['phone-preview-gate.mjs', 'capture', 'looked', 'EMULATED ONLY', 'PHONE_PREVIEW_GATE', '320', 'Not proven', 'EMULATION_HARNESS.md', 'stuck.html']) assert.ok(page.includes(needle), needle);
});

test('vendored lib: previewKind names the preview shapes and nothing else (F2, 2026-12-31)', () => {
  const { previewKind } = lib();
  assert.equal(previewKind('https://quiet-river-1.trycloudflare.com/a.html'), 'tunnel');
  assert.equal(previewKind('https://claude.ai/artifact/11111111-2222-3333-4444-555555555555'), 'artifact');
  assert.equal(previewKind('https://mazer-abc-fawxzzy.vercel.app/'), 'deployed');
  assert.equal(previewKind('https://account.fawxzzy.com/'), 'deployed');
  for (const u of ['http://localhost:3000/', 'https://github.com/fawxzzy/playbook/pull/1', 'https://claude.ai/code/artifacts', 'https://fawxzzy.com.evil.io/', 'https://notvercel.app/', 'http://fawxzzy.com/']) assert.equal(previewKind(u), null, u);
});
