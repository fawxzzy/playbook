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
} from '../../scripts/card-log-parity.mjs';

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
  assert.equal(manifest.schema, 'playbook.card-log-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the hook, the CLI, the skill and its page', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of ['hooks/card-log.cjs', 'scripts/card-log.mjs', 'skills/card-log/SKILL.md']) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'CARD_LOG.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('card-log-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const hook = path.join(copy, 'hooks', 'card-log.cjs');
    fs.appendFileSync(hook, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(hook, fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'card-log.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'card-log.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/card-log.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'hooks', 'extra.cjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited hook', () => {
  const dir = tmp('card-log-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'hooks', 'card-log.cjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:hooks/card-log.cjs']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const io = { out: (s) => out.push(s), err: () => {} };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /card-log-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('card-log-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'card-log-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED copy: laid out as an install, run as an install runs it ---------------------------------------------------
const SID = '705c8d34-0000-0000-0000-000000000001';
const CARD = { questions: [{ question: 'PR #955 is ready. How should I deploy?', header: 'Deploy', options: [{ label: 'Ship paused' }, { label: 'Restore old Daily first (Recommended)' }, { label: 'Hold all deploys' }] }] };

const install = () => {
  const home = tmp('card-log-install-');
  for (const entry of readManifest().files) {
    if (entry.role === 'test') continue;
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(VENDOR_DIR, rel(entry.path)), target);
  }
  return home;
};
const hook = (home, input, env = {}) =>
  spawnSync(process.execPath, [path.join(home, 'hooks', 'card-log.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CARD_LOG_HOME: home, ...env } });
const log = (home) => fs.readFileSync(path.join(home, 'state', 'cards.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const pre = { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: SID, tool_use_id: 'tu1', cwd: 'C:/x', tool_input: CARD };
const post = (resp) => ({ ...pre, hook_event_name: 'PostToolUse', tool_response: resp });

test('REPLAY Mazer 2026-12-29: a card opens, is answered by a click; the receipt says card source and offered label, no typed words', () => {
  const home = install();
  try {
    assert.match(hook(home, pre).stdout, /CARD OPEN/);
    assert.equal(hook(home, post('Your questions have been answered: "PR #955 is ready. How should I deploy?"="Ship paused". You can now continue')).stdout, '');
    const rows = log(home);
    assert.deepEqual(rows.map((r) => r.kind), ['open', 'answer']);
    assert.equal(rows[1].source, 'card');
    assert.equal(rows[1].answers[0].answer, 'Ship paused');
    assert.equal(rows[1].answers[0].freeText, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a card that closes with no answer tells the session to re-ask in text and park, never to default', () => {
  const home = install();
  try {
    hook(home, pre);
    const out = JSON.parse(hook(home, post('The user did not answer.')).stdout).hookSpecificOutput;
    assert.match(out.additionalContext, /GOT NO ANSWER/);
    assert.match(out.additionalContext, /Re-ask/);
    assert.match(out.additionalContext, /park/);
    assert.equal(log(home).at(-1).status, 'unanswered');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a card still open when he next types is announced, then abandoned after two tells; kill switch silences it', () => {
  const home = install();
  try {
    hook(home, pre);
    const submit = { hook_event_name: 'UserPromptSubmit', session_id: SID, cwd: 'C:/x', prompt: 'keep going' };
    assert.match(JSON.parse(hook(home, submit).stdout).hookSpecificOutput.additionalContext, /UNANSWERED CARD[\s\S]*Never proceed on a default/);
    assert.match(hook(home, submit).stdout, /UNANSWERED CARD/);
    assert.equal(hook(home, submit).stdout, '', 'abandoned after TELL_MAX tells');
    assert.ok(log(home).some((r) => r.kind === 'stale' && r.abandoned));
    assert.equal(hook(home, pre, { CARD_LOG: 'off' }).stdout, '');
    assert.equal(hook(home, { not: 'a hook input' }).status, 0, 'fails open');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
