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
} from '../../scripts/open-work-parity.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rel = (p) => p.split('/').join(path.sep);

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });

test('vendored copy matches MANIFEST.json byte for byte (sha256, size, no extra files)', () => {
  const result = checkVendored();
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.equal(result.checked, FILES.length);
});

test('manifest lists exactly the files the parity script knows, each with a real sha256', () => {
  const manifest = readManifest();
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the rule, the Stop gate, the SessionStart hook, the CLI, the skill and the wake mod', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of [
    'hooks/open-work-gate.cjs',
    'hooks/open-work-start.cjs',
    'scripts/open-work-lib.cjs',
    'scripts/open-work.mjs',
    'skills/open-work/SKILL.md',
    'skills/open-work-wake/hooks/register.ts',
    'skills/open-work-wake/hooks/hooks.json'
  ]) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'OPEN_WORK.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('open-work-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const gate = path.join(copy, 'hooks', 'open-work-gate.cjs');
    fs.appendFileSync(gate, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(gate, fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'open-work-gate.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'open-work.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/open-work.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'hooks', 'extra.cjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
    fs.rmSync(path.join(copy, 'hooks', 'extra.cjs'));
    // CRLF conversion (a checkout that rewrites line endings) is a byte change too
    const skill = path.join(copy, 'skills', 'open-work', 'SKILL.md');
    fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace(/\n/g, '\r\n'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited hook, machine-local wake files only need to exist', () => {
  const dir = tmp('open-work-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'skills', 'open-work-wake', 'hooks', 'register.ts'), '// local HOME edit\n');
    assert.equal(checkInstalled(home).ok, true, 'register.ts is machineLocal');
    fs.appendFileSync(path.join(home, 'hooks', 'open-work-gate.cjs'), '\n// edited');
    const result = checkInstalled(home);
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems.map((p) => `${p.kind}:${p.path}`), ['drift:hooks/open-work-gate.cjs']);
    fs.rmSync(path.join(home, 'scripts', 'open-work-lib.cjs'));
    assert.ok(checkInstalled(home).problems.some((p) => p.kind === 'missing' && p.path === 'scripts/open-work-lib.cjs'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 1 on drift, 2 on a bad flag combination', () => {
  const out = [];
  const err = [];
  const io = { out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('open-work-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the parity script runs as a command', () => {
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'open-work-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED copy: laid out as an install, run as an install runs it ----------------------------------------------
// a once-a-day watch cron that cannot fire inside the gate's 30 minute wake window, whatever time the test runs
const farCron = () => {
  const t = new Date();
  return `${t.getMinutes()} ${(t.getHours() + 12) % 24} * * *`;
};
const T0 = Date.parse('2026-12-29T09:42:23Z');

const install = () => {
  const home = tmp('open-work-install-');
  for (const entry of readManifest().files) {
    if (entry.role === 'test' || entry.role === 'wake' || entry.role === 'wake-test') continue;
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(VENDOR_DIR, rel(entry.path)), target);
  }
  return home;
};
const stopInput = (over = {}) => ({
  hook_event_name: 'Stop',
  session_id: 'ccb117ac-0000',
  background_tasks: [],
  session_crons: [],
  last_assistant_message: '[Playbook] all merged. No action needed.',
  ...over
});
const runHook = (home, file, input, env = {}) =>
  spawnSync(process.execPath, [path.join(home, 'hooks', file)], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, OPEN_WORK_HOME: home, ...env } });
const lib = (home) => {
  process.env.OPEN_WORK_HOME = home;
  return require(path.join(home, 'scripts', 'open-work-lib.cjs'));
};
const record = (L, sid, items) => ({ ...L.newRecord(sid, { project: 'playbook', doneMeans: items.join('; '), items }) });

test('REPLAY Playbook 2026-12-29 09:42 UTC: "all three re-pins merged ... no action needed", no helper, only the 3-hourly watch cron -> the Stop gate blocks', () => {
  const home = install();
  try {
    const L = lib(home);
    L.save(record(L, 'ccb117ac-0000', ['step 4 re-pins and join', 'step 5 part 2', '#113 follow-ups', 'Fitness and website deploy decision']));
    const input = stopInput({
      last_assistant_message: '[Playbook] All three re-pins merged on green exact heads and the workers are stopped. No action needed.',
      session_crons: [{ cron: farCron() }]
    });
    const out = JSON.parse(runHook(home, 'open-work-gate.cjs', input).stdout);
    assert.equal(out.decision, 'block');
    assert.match(out.reason, /OPEN WORK, do not end the turn: 4 item\(s\)/);
    assert.match(out.reason, /Fitness and website deploy decision/);
    const rows = fs.readFileSync(path.join(home, 'state', 'open-work-gate.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(rows.at(-1).decision, 'block');
    assert.equal(rows.at(-1).why, 'stall');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY Job 2026-12-29 04:20 UTC: "Needs you: approve the fill queue", no helper -> blocked; the reply wording never matters', () => {
  const home = install();
  try {
    const L = lib(home);
    L.save(record(L, '91347494', ['run the fill queue', 'log each submit']));
    const input = stopInput({ session_id: '91347494', last_assistant_message: '[Job] Prompt-free work is done.\n\nNeeds you: approve the fill queue (6 forms) before I start.' });
    assert.equal(JSON.parse(runHook(home, 'open-work-gate.cjs', input).stdout).decision, 'block');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY Mazer 2026-12-29 07:35 UTC: "Waiting on: two background shells" -> allowed at first, blocked once the shells have made no progress for 30 min', () => {
  const home = install();
  try {
    const L = lib(home);
    L.save(record(L, 'c486da7a', ['build the parity script', 'land the Daily lane']));
    const shells = stopInput({
      session_id: 'c486da7a',
      last_assistant_message: '[Mazer] Waiting on: two background shells carried over from before the clear.',
      background_tasks: [{ type: 'shell', status: 'running', command: 'node scripts/a.mjs' }, { type: 'shell', status: 'running', command: 'node scripts/b.mjs' }]
    });
    const rec = L.load('c486da7a');
    assert.equal(L.decide(shells, rec, T0).why, 'helper');
    assert.equal(L.decide(shells, rec, T0 + 31 * 60_000).action, 'block');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a session that would have stalled and did not: blocked, finishes the item with evidence through the CLI, then the stop is allowed', () => {
  const home = install();
  try {
    const L = lib(home);
    L.save(record(L, 'ccb117ac-0000', ['merge the stall fix']));
    assert.equal(JSON.parse(runHook(home, 'open-work-gate.cjs', stopInput()).stdout).decision, 'block');
    const env = { ...process.env, OPEN_WORK_HOME: home, CLAUDE_CODE_SESSION_ID: 'ccb117ac-0000' };
    const refused = spawnSync(process.execPath, [path.join(home, 'scripts', 'open-work.mjs'), 'done', 'i1', '--evidence', 'done'], { encoding: 'utf8', env });
    assert.notEqual(refused.status, 0, 'a bare "done" is not evidence');
    const closed = spawnSync(process.execPath, [path.join(home, 'scripts', 'open-work.mjs'), 'done', 'i1', '--evidence', 'PR 115 merged on green exact head'], { encoding: 'utf8', env });
    assert.equal(closed.status, 0, closed.stderr);
    assert.equal(runHook(home, 'open-work-gate.cjs', stopInput()).stdout, '', 'all items done: the turn may end');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('gate allows a stop while a subagent runs or a wake is within 30 min, fails open on garbage, and honours the kill switch', () => {
  const home = install();
  try {
    const L = lib(home);
    L.save(record(L, 'ccb117ac-0000', ['finish the build']));
    const withAgent = stopInput({ background_tasks: [{ type: 'subagent', status: 'running', description: 'lane worker' }] });
    assert.equal(runHook(home, 'open-work-gate.cjs', withAgent).stdout, '');
    const soon = new Date(Date.now() + 5 * 60_000).toISOString();
    assert.equal(runHook(home, 'open-work-gate.cjs', stopInput({ session_crons: [{ nextFireAt: soon }] })).stdout, '');
    assert.equal(runHook(home, 'open-work-gate.cjs', '{not json').stdout, '');
    assert.equal(runHook(home, 'open-work-gate.cjs', stopInput(), { OPEN_WORK_GATE: 'off' }).stdout, '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('SessionStart hook adopts the record across /clear and lists the open items', () => {
  const home = install();
  try {
    const L = lib(home);
    L.save(record(L, 'aaaaaaaa-1111', ['ship the gate']));
    fs.mkdirSync(path.join(home, 'handoffs'), { recursive: true });
    fs.writeFileSync(path.join(home, 'handoffs', 'pending-x.json'), JSON.stringify({ pid: 4242, sid: 'aaaaaaaa-1111', at: Date.now() }));
    const res = runHook(home, 'open-work-start.cjs', { hook_event_name: 'SessionStart', session_id: 'bbbbbbbb-2222', source: 'clear' }, { CLAUDE_PID: '4242' });
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /Open work carried over \(adopted from aaaaaaaa\)/);
    assert.match(ctx, /ship the gate/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sha256 helper agrees with the manifest for the gate hook', () => {
  const entry = readManifest().files.find((file) => file.path === 'hooks/open-work-gate.cjs');
  assert.equal(sha256(fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'open-work-gate.cjs'))), entry.sha256);
});
