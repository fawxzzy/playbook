import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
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
  runCli,
  sha256
} from '../../scripts/session-post-parity.mjs';
import { VENDOR_DIR as OPEN_WORK_DIR } from '../../scripts/open-work-parity.mjs';
import { makeVendorPackage } from '../../scripts/claude-vendor-parity.mjs';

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
  assert.equal(manifest.schema, 'playbook.session-post-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the Stop gate, the lib, the CLI, the skill and its page', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of ['hooks/session-post-gate.cjs', 'scripts/session-post-lib.cjs', 'scripts/session-post.mjs', 'skills/session-post/SKILL.md']) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'SESSION_POST.md')));
});

test('the quiet half lives in the open-work wake mod and that manifest carries it (one threshold, two packages)', () => {
  const wake = JSON.parse(fs.readFileSync(path.join(OPEN_WORK_DIR, MANIFEST_FILE), 'utf8')).files.find((entry) => entry.path === 'skills/open-work-wake/hooks/register.ts');
  assert.ok(wake, 'register.ts is vendored with open-work');
  const source = fs.readFileSync(path.join(OPEN_WORK_DIR, 'skills', 'open-work-wake', 'hooks', 'register.ts'), 'utf8');
  const minutes = Number(source.match(/export const QUIET_MS = (\d+) \* 60_000/)?.[1]);
  const lib = fs.readFileSync(path.join(VENDOR_DIR, 'scripts', 'session-post-lib.cjs'), 'utf8');
  const libMinutes = Number(lib.match(/const QUIET_MS = (\d+) \* 60_000/)?.[1]);
  assert.ok(minutes > 0 && minutes === libMinutes, `wake mod ${minutes} min vs lib ${libMinutes} min`);
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('session-post-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const gate = path.join(copy, 'hooks', 'session-post-gate.cjs');
    fs.appendFileSync(gate, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(gate, fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'session-post-gate.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'session-post.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/session-post.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'hooks', 'extra.cjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
    fs.rmSync(path.join(copy, 'hooks', 'extra.cjs'));
    const skill = path.join(copy, 'skills', 'session-post', 'SKILL.md');
    fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace(/\n/g, '\r\n'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift'], 'CRLF conversion is a byte change too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited hook or a missing file', () => {
  const dir = tmp('session-post-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'hooks', 'session-post-gate.cjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:hooks/session-post-gate.cjs']);
    fs.rmSync(path.join(home, 'scripts', 'session-post-lib.cjs'));
    assert.ok(checkInstalled(home).problems.some((p) => p.kind === 'missing' && p.path === 'scripts/session-post-lib.cjs'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--write --from copies the installed files in and rewrites the manifest (round trip on a scratch package)', () => {
  const dir = tmp('session-post-write-');
  try {
    const home = path.join(dir, 'home');
    fs.mkdirSync(path.join(home, 'a'), { recursive: true });
    fs.writeFileSync(path.join(home, 'a', 'one.txt'), 'one\n');
    fs.writeFileSync(path.join(home, 'two.txt'), 'two\n');
    const vendor = path.join(dir, 'vendor');
    const pkg = makeVendorPackage({ id: 'scratch', dirName: 'claude-scratch', schema: 'playbook.scratch-vendor.v1', homeEnv: 'SCRATCH_HOME', files: [{ path: 'a/one.txt', role: 'x' }, { path: 'two.txt', role: 'y', machineLocal: true }] });
    const manifest = pkg.writeFromInstalled(home, vendor);
    assert.equal(manifest.files.length, 2);
    assert.equal(pkg.checkVendored(vendor).ok, true);
    assert.equal(manifest.files[0].sha256, sha256(Buffer.from('one\n')));
    assert.equal(manifest.files[1].machineLocal, true);
    fs.writeFileSync(path.join(home, 'two.txt'), 'local edit\n');
    assert.equal(pkg.checkInstalled(home, vendor).ok, true, 'machineLocal files only need to exist');
    fs.writeFileSync(path.join(home, 'a', 'one.txt'), 'changed\n');
    assert.equal(pkg.checkInstalled(home, vendor).ok, false);
    assert.throws(() => pkg.writeFromInstalled(path.join(dir, 'nope'), vendor), /installed file missing/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const err = [];
  const io = { out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /session-post-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('session-post-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'session-post-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED copy: laid out as an install, run as an install runs it ------------------------------------------------
const NOW = Date.now();
const SID = 'f1a2b3c4-0000';

const install = () => {
  const home = tmp('session-post-install-');
  const put = (dir, entry) => {
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(dir, rel(entry.path)), target);
  };
  for (const entry of readManifest().files) if (entry.role !== 'test') put(VENDOR_DIR, entry);
  // the gate needs the open-work record lib it reads the record with
  put(OPEN_WORK_DIR, { path: 'scripts/open-work-lib.cjs' });
  return home;
};
const openWorkLib = (home) => {
  process.env.OPEN_WORK_HOME = home;
  return createRequireFor(home)('./scripts/open-work-lib.cjs');
};
const createRequireFor = (home) => createRequire(path.join(home, 'x.cjs'));

const record = (L, items, { done = false, parkIdx = -1, need = '', seedKey = 'contract-1' } = {}) => {
  const rec = L.newRecord(SID, { project: 'finance', doneMeans: items.join('; '), items, seedKey });
  rec.items.forEach((item, index) => {
    if (done) { item.state = 'done'; item.evidence = 'PR 21 merged, deployed ccc23ca'; item.doneAt = new Date(NOW - 60_000).toISOString(); }
    if (index === parkIdx) { item.state = 'zac'; item.need = need; }
  });
  return rec;
};
const row = (type, content) => ({ type, message: { role: type, content }, timestamp: new Date(NOW - 5000).toISOString() });
const transcript = (dir, ...rows) => {
  const file = path.join(dir, 't.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return file;
};
const runGate = (home, input, env = {}) =>
  spawnSync(process.execPath, [path.join(home, 'hooks', 'session-post-gate.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, OPEN_WORK_HOME: home, ...env } });
const stopIn = (file) => ({ hook_event_name: 'Stop', session_id: SID, transcript_path: file });
const prompt = row('user', 'finish it');
const wrap = row('assistant', [{ type: 'text', text: '[Finance] live. No action needed.' }]);
const pushed = row('assistant', [{ type: 'tool_use', id: 'p1', name: 'PushNotification', input: { message: '[finance] done' } }]);
// The success text is an assumption (never seen on this machine); the failure text is the real 2026-12-30 result copied from three transcripts.
const pushOk = row('user', [{ type: 'tool_result', tool_use_id: 'p1', content: 'Notification sent to your phone.' }]);
const pushDisabled = row('user', [{ type: 'tool_result', tool_use_id: 'p1', content: 'Push not sent — mobile push is disabled in /config.' }]);

test('REPLAY Finance 2026-12-29 ~23:00 ET: everything live, all items done, the turn holds no PushNotification -> the Stop gate blocks ONCE with the one line to send', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    L.save(record(L, ['deploy the build', 'move the aliases', 'verify live'], { done: true }));
    const file = transcript(home, prompt, wrap);
    const first = JSON.parse(runGate(home, stopIn(file)).stdout);
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /PushNotification/);
    assert.match(first.reason, /\[finance\] done, 3 items/);
    assert.equal(runGate(home, stopIn(file)).stdout, '', 'the second stop for the same event is not blocked again');
    const rows = fs.readFileSync(path.join(home, 'state', 'session-post.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(rows[0].decision, 'block');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY Job 2026-12-29 4:33 PM ET: finished, Zac must act on parked items, no push in the turn -> blocked with the need line', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    L.save(record(L, ['fill the queue', 'submit the forms'], { parkIdx: 1, need: 'type the SMS code Dice sends to your phone' }));
    const out = JSON.parse(runGate(home, stopIn(transcript(home, prompt, wrap))).stdout);
    assert.equal(out.decision, 'block');
    assert.match(out.reason, /needs you: type the SMS code/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a PushNotification call in the turn satisfies the gate and is logged as posted; an earlier turn does not count', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    L.save(record(L, ['ship it'], { done: true }));
    assert.equal(runGate(home, stopIn(transcript(home, prompt, pushed, pushOk, wrap))).stdout, '');
    const rows = fs.readFileSync(path.join(home, 'state', 'session-post.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(rows.at(-1).decision, 'posted');
    // a new batch (new contract line) with the push only in an earlier turn is not satisfied
    L.save(record(L, ['next batch item'], { done: true, seedKey: 'contract-2' })); // a new contract line is a new seedKey
    const later = transcript(home, prompt, pushed, pushOk, row('user', 'new task'), wrap);
    assert.equal(JSON.parse(runGate(home, stopIn(later)).stdout).decision, 'block');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY 2026-12-30 owner machine: the push tool answers "Push not sent - mobile push is disabled" -> not a post: block, ONE retry block, then never a third; log undelivered, record nothing as posted', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    L.save(record(L, ['ship it'], { done: true }));
    const file = transcript(home, prompt, pushed, pushDisabled, wrap);
    const first = JSON.parse(runGate(home, stopIn(file)).stdout);
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /did NOT go out/);
    assert.match(first.reason, /--via ledger-only/);
    const retry = JSON.parse(runGate(home, stopIn(file)).stdout);
    assert.equal(retry.decision, 'block', 'the push failed after the first block: exactly one retry block');
    assert.equal(runGate(home, stopIn(file)).stdout, '', 'never a third block: the failed push cannot loop the session');
    const rows = fs.readFileSync(path.join(home, 'state', 'session-post.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(rows.map((r) => r.decision), ['block', 'block', 'allow']);
    assert.match(rows[0].undelivered, /not sent/);
    assert.equal(rows.some((r) => r.decision === 'posted'), false, 'a failed push is never logged as posted');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a missing transcript fails open: the gate never guesses and never re-blocks every six hours', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    L.save(record(L, ['ship it'], { done: true }));
    assert.equal(runGate(home, stopIn(path.join(home, 'nope.jsonl'))).stdout, '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('fails open on garbage, a session with no record, and the kill switches; warn mode never blocks', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    const file = transcript(home, prompt, wrap);
    assert.equal(spawnSync(process.execPath, [path.join(home, 'hooks', 'session-post-gate.cjs')], { input: '{nope', encoding: 'utf8', env: { ...process.env, OPEN_WORK_HOME: home } }).stdout, '');
    assert.equal(runGate(home, stopIn(file)).stdout, '', 'no record: session not covered');
    L.save(record(L, ['x'], { done: true }));
    assert.equal(runGate(home, stopIn(file), { SESSION_POST: 'off' }).stdout, '');
    assert.equal(runGate(home, stopIn(file), { SESSION_POST: 'warn' }).stdout, '');
    fs.mkdirSync(path.join(home, 'state', 'session-post'), { recursive: true });
    fs.writeFileSync(path.join(home, 'state', 'session-post', '_off'), 'x');
    assert.equal(runGate(home, stopIn(file)).stdout, '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('CLI: show lists what is due, mark records the post, then the gate allows', () => {
  const home = install();
  try {
    const L = openWorkLib(home);
    L.save(record(L, ['x'], { done: true }));
    const env = { ...process.env, OPEN_WORK_HOME: home, CLAUDE_CODE_SESSION_ID: SID };
    const cli = (...args) => spawnSync(process.execPath, [path.join(home, 'scripts', 'session-post.mjs'), ...args], { encoding: 'utf8', env });
    assert.match(cli('show').stdout, /\[DUE\]\s+finish/);
    assert.equal(cli('mark', '--event', 'finish', '--via', 'phone call').status, 0);
    assert.match(cli('show').stdout, /\[posted\]\s+finish/);
    assert.equal(runGate(home, stopIn(transcript(home, prompt, wrap))).stdout, '');
    assert.equal(cli('mark', '--event', 'bogus').status, 2);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
