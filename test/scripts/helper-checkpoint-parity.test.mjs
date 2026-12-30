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
} from '../../scripts/helper-checkpoint-parity.mjs';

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
  assert.equal(manifest.schema, 'playbook.helper-checkpoint-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the hook, the CLI, the skill and its page', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of ['hooks/helper-checkpoint.cjs', 'scripts/helper-checkpoint.mjs', 'skills/helper-checkpoint/SKILL.md']) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'HELPER_CHECKPOINT.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('helper-checkpoint-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const hook = path.join(copy, 'hooks', 'helper-checkpoint.cjs');
    fs.appendFileSync(hook, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(hook, fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'helper-checkpoint.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'helper-checkpoint.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/helper-checkpoint.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'hooks', 'extra.cjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited hook', () => {
  const dir = tmp('helper-checkpoint-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'hooks', 'helper-checkpoint.cjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:hooks/helper-checkpoint.cjs']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const io = { out: (s) => out.push(s), err: () => {} };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /helper-checkpoint-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('helper-checkpoint-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'helper-checkpoint-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED copy: laid out as an install, run as an install runs it ---------------------------------------------------
const SID = '705c8d34-0000-0000-0000-000000000001';
const AGENT = 'a6052811f3fe9b330';
const MIN = 60_000;

const install = () => {
  const home = tmp('helper-checkpoint-install-');
  for (const entry of readManifest().files) {
    if (entry.role === 'test') continue;
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(VENDOR_DIR, rel(entry.path)), target);
  }
  return home;
};
const hook = (home, input, env = {}) =>
  spawnSync(process.execPath, [path.join(home, 'hooks', 'helper-checkpoint.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, HELPER_CHECKPOINT_HOME: home, ...env } });
const cli = (home, ...args) =>
  spawnSync(process.execPath, [path.join(home, 'scripts', 'helper-checkpoint.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, HELPER_CHECKPOINT_HOME: home } });
const record = (home, agent = AGENT) => JSON.parse(fs.readFileSync(path.join(home, 'state', 'helper-checkpoints', `${agent}.json`), 'utf8'));
const log = (home) => fs.readFileSync(path.join(home, 'state', 'helper-checkpoints.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const call = (tool_name, tool_input, extra = {}) => ({ hook_event_name: 'PostToolUse', session_id: SID, agent_id: AGENT, agent_type: 'general-purpose', cwd: 'C:/x', tool_name, tool_input, tool_response: 'ok', ...extra });

test('REPLAY live probe 2026-12-30: start, first call, a note from the helper command, a hand-back and a stop leave a record; a helper that handed back is never reported as ended with no report', () => {
  const home = install();
  try {
    const started = JSON.parse(hook(home, { hook_event_name: 'SubagentStart', session_id: SID, agent_id: AGENT, agent_type: 'general-purpose' }).stdout);
    assert.equal(started.hookSpecificOutput.hookEventName, 'SubagentStart');
    assert.match(started.hookSpecificOutput.additionalContext, /helper-checkpoint\.mjs note --step/);
    hook(home, call('Bash', { command: 'ls hooks' }));
    hook(home, call('Bash', { command: 'node ~/.claude/scripts/helper-checkpoint.mjs note --step "live probe: listed hooks folder" --next "end the probe"' }));
    hook(home, call('SubagentHandback', { message: 'done (step 3 failed as allowed)' }));
    hook(home, { hook_event_name: 'SubagentStop', session_id: SID, agent_id: AGENT, agent_type: 'general-purpose', last_assistant_message: '' });
    const st = record(home);
    assert.equal(st.sid, SID);
    assert.equal(st.tools, 3);
    assert.deepEqual(st.notes.map((n) => [n.step, n.next]), [['live probe: listed hooks folder', 'end the probe']]);
    assert.equal(st.handedBack, true);
    assert.equal(st.endedEmpty, false);
    assert.deepEqual(log(home).map((r) => r.kind), ['start', 'first-call', 'note', 'stop']);
    const prompt = hook(home, { hook_event_name: 'UserPromptSubmit', session_id: SID, cwd: 'C:/x' });
    assert.equal(prompt.stdout, '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY Mazer server helper (90 minutes without progress): the parent is told at its next prompt, twice at most; a main-thread call writes no record', () => {
  const home = install();
  try {
    hook(home, { ...call('Bash', { command: 'node scripts/devserver.mjs ensure' }), agent_id: undefined });
    assert.equal(fs.existsSync(path.join(home, 'state', 'helper-checkpoints')), false, 'main thread leaves nothing');
    hook(home, call('Bash', { command: 'node scripts/devserver.mjs ensure' }));
    const file = path.join(home, 'state', 'helper-checkpoints', `${AGENT}.json`);
    const st = record(home);
    st.last = Date.now() - 90 * MIN;
    fs.writeFileSync(file, JSON.stringify(st));
    const prompt = { hook_event_name: 'UserPromptSubmit', session_id: SID, cwd: 'C:/x' };
    const first = JSON.parse(hook(home, prompt).stdout).hookSpecificOutput.additionalContext;
    assert.match(first, /HELPER SILENT: general-purpose a6052811f3fe9b330 has made no tool call for 1\.5 h/);
    assert.match(first, /devserver\.mjs ensure/);
    assert.match(first, /helper-checkpoint\.mjs resume a6052811f3fe9b330/);
    assert.match(hook(home, prompt).stdout, /HELPER SILENT/);
    assert.equal(hook(home, prompt).stdout, '', 'two tells at most');
    assert.ok(log(home).some((r) => r.kind === 'silent'));
    const resume = cli(home, 'resume', 'a60528');
    assert.equal(resume.status, 0, resume.stderr);
    assert.match(resume.stdout, /RESUME BRIEF for helper a6052811f3fe9b330/);
    assert.match(resume.stdout, /do NOT redo a finished step/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a helper that stops with no message and no hand-back is named once as ended with no report; the kill switch silences the hook; garbage input fails open', () => {
  const home = install();
  try {
    hook(home, call('Edit', { file_path: 'C:/wt/logo/a.svg' }));
    hook(home, { hook_event_name: 'SubagentStop', session_id: SID, agent_id: AGENT, last_assistant_message: '' });
    assert.equal(record(home).endedEmpty, true);
    assert.match(hook(home, { hook_event_name: 'UserPromptSubmit', session_id: SID, cwd: 'C:/x' }).stdout, /HELPER ENDED WITH NO REPORT/);
    assert.equal(hook(home, call('Bash', { command: 'ls' }), { HELPER_CHECKPOINT: 'off' }).stdout, '');
    assert.equal(hook(home, { not: 'a hook input' }).status, 0);
    assert.equal(spawnSync(process.execPath, [path.join(home, 'hooks', 'helper-checkpoint.cjs')], { input: 'not json{{', encoding: 'utf8', env: { ...process.env, HELPER_CHECKPOINT_HOME: home } }).status, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
