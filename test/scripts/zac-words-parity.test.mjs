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
} from '../../scripts/zac-words-parity.mjs';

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
  assert.equal(manifest.schema, 'playbook.zac-words-vendor.v1');
  assert.deepEqual(manifest.files.map((entry) => entry.path), FILES.map((entry) => entry.path));
  for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
});

test('the package carries the gate, the verifier lib, the CLI, the changed spec-brief files, the skill and its page', () => {
  const paths = new Set(readManifest().files.map((entry) => entry.path));
  for (const required of ['hooks/zac-words-gate.cjs', 'scripts/zac-words-lib.cjs', 'scripts/zac-words.mjs', 'scripts/spec-brief.mjs', 'scripts/lib/spec-brief-lib.cjs', 'skills/zac-words/SKILL.md']) assert.ok(paths.has(required), required);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'ZAC_WORDS.md')));
});

test('drift is caught: one changed byte, a missing file and an untracked extra file each fail the check', () => {
  const dir = tmp('zac-words-vendor-');
  try {
    const copy = path.join(dir, 'v');
    copyDir(VENDOR_DIR, copy);
    assert.equal(checkVendored(copy).ok, true);
    const gate = path.join(copy, 'hooks', 'zac-words-gate.cjs');
    fs.appendFileSync(gate, ' ');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift']);
    fs.writeFileSync(gate, fs.readFileSync(path.join(VENDOR_DIR, 'hooks', 'zac-words-gate.cjs')));
    fs.rmSync(path.join(copy, 'scripts', 'zac-words.mjs'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => `${p.kind}:${p.path}`), ['missing:scripts/zac-words.mjs']);
    copyDir(VENDOR_DIR, copy);
    fs.writeFileSync(path.join(copy, 'hooks', 'extra.cjs'), '//');
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['extra']);
    fs.rmSync(path.join(copy, 'hooks', 'extra.cjs'));
    const skill = path.join(copy, 'skills', 'zac-words', 'SKILL.md');
    fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace(/\n/g, '\r\n'));
    assert.deepEqual(checkVendored(copy).problems.map((p) => p.kind), ['drift'], 'CRLF conversion is a byte change too');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed check: SKIP when nothing is installed, PASS on identical files, FAIL on an edited gate or a missing file', () => {
  const dir = tmp('zac-words-home-');
  try {
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    assert.equal(checkInstalled(empty).skipped, true);
    const home = path.join(dir, 'home');
    copyDir(VENDOR_DIR, home);
    fs.rmSync(path.join(home, MANIFEST_FILE));
    assert.equal(checkInstalled(home).ok, true);
    fs.appendFileSync(path.join(home, 'hooks', 'zac-words-gate.cjs'), '\n// edited');
    assert.deepEqual(checkInstalled(home).problems.map((p) => `${p.kind}:${p.path}`), ['drift:hooks/zac-words-gate.cjs']);
    fs.rmSync(path.join(home, 'scripts', 'zac-words-lib.cjs'));
    assert.ok(checkInstalled(home).problems.some((p) => p.kind === 'missing' && p.path === 'scripts/zac-words-lib.cjs'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI exit codes: 0 on the vendored check, 2 on --write without --from, SKIP on an empty home; runs as a command', () => {
  const out = [];
  const err = [];
  const io = { out: (s) => out.push(s), err: (s) => err.push(s) };
  assert.equal(runCli([], io), 0);
  assert.match(out.join('\n'), /zac-words-parity: vendored PASS/);
  assert.equal(runCli(['--write'], io), 2);
  const dir = tmp('zac-words-cli-');
  try {
    assert.equal(runCli(['--installed', dir], io), 0);
    assert.match(out.join('\n'), /SKIP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'zac-words-parity.mjs'), '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

// ---- behaviour of the VENDORED copy: laid out as an install, run as an install runs it, against a synthetic transcript -----------------------
const SID = 'aaaa1111-2222-3333-4444-555566667777';
const S8 = SID.slice(0, 8);
const TYPED = 'The streak counts logins only, nothing to do with finishing a maze.';

const install = () => {
  const home = tmp('zac-words-install-');
  for (const entry of readManifest().files) {
    if (entry.role === 'test') continue;
    const target = path.join(home, rel(entry.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(VENDOR_DIR, rel(entry.path)), target);
  }
  const proj = path.join(home, 'projects', 'C--proj');
  fs.mkdirSync(proj, { recursive: true });
  const rows = [
    { type: 'user', message: { role: 'user', content: 'Keep going until everything is live.' }, timestamp: '2026-12-29T22:00:00.000Z' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_card', name: 'AskUserQuestion', input: { questions: [{ question: 'How should I deploy?' }] } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_card', content: 'User has answered your questions: "How should I deploy?"="Ship paused".' }] }, timestamp: '2026-12-29T23:49:15.000Z' },
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text: TYPED }] }, timestamp: '2026-12-29T22:50:09.000Z' },
    { type: 'user', message: { role: 'user', content: '<system-reminder>The streak counts level finishes</system-reminder>' }, timestamp: '2026-12-29T22:51:00.000Z' }
  ];
  fs.writeFileSync(path.join(proj, `${SID}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return home;
};
const env = (home, extra = {}) => ({ ...process.env, ZAC_WORDS_HOME: home, SPEC_BRIEF_HOME: home, CLAUDE_CODE_SESSION_ID: SID, ...extra });
const cli = (home, args) => spawnSync(process.execPath, [path.join(home, 'scripts', 'zac-words.mjs'), ...args], { encoding: 'utf8', env: env(home) });
const gate = (home, input, extra = {}) => spawnSync(process.execPath, [path.join(home, 'hooks', 'zac-words-gate.cjs')], { input: JSON.stringify(input), encoding: 'utf8', env: env(home, extra) });

test('REPLAY #960 (installed copy): his real words cite with a line; the coordinator paraphrase is refused', () => {
  const home = install();
  try {
    const ok = cli(home, ['cite', '--quote', 'The streak counts logins only', '--where', `${S8}:L4`]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /^Zac typed: "The streak counts logins only" \(aaaa1111:L4 2026-12-29T22:50Z\)/);
    const bad = cli(home, ['cite', '--quote', 'the streak is login-only, finishing a maze never moves it', '--where', S8]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /REFUSED/);
    assert.equal(cli(home, ['cite', '--quote', 'The streak counts level finishes', '--where', S8]).status, 1, 'a hook injection is not typed words');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('REPLAY Ship paused (installed copy): a clicked card label is refused as typed words and recorded as a card answer', () => {
  const home = install();
  try {
    const typed = cli(home, ['cite', '--quote', 'Ship paused', '--where', S8]);
    assert.equal(typed.status, 1);
    assert.match(typed.stderr, /clicked card answer/);
    const card = cli(home, ['cite', '--quote', 'Ship paused', '--where', `card:${S8}`]);
    assert.equal(card.status, 0, card.stderr);
    assert.match(card.stdout, /^Card answer \(not his typed words\): "Ship paused" \(card:aaaa1111:L3 /);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('gate (installed copy): denies an unproven claim on a writer command, passes a receipted one, ignores a heredoc that only contains the text', () => {
  const home = install();
  try {
    const bad = gate(home, { tool_name: 'Bash', session_id: SID, tool_input: { command: 'node ~/.claude/scripts/open-work.mjs add "Zac 12-29 pm: Ship paused"' } });
    assert.equal(bad.status, 0);
    assert.equal(JSON.parse(bad.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const receipt = `Zac typed: \\"${TYPED}\\" (${S8}:L4 2026-12-29T22:50Z)`;
    const good = gate(home, { tool_name: 'Bash', session_id: SID, tool_input: { command: `node ~/.claude/scripts/open-work.mjs add "Zac decided: ${receipt}"` } });
    assert.equal(good.stdout, '');
    const heredoc = gate(home, { tool_name: 'Bash', session_id: SID, tool_input: { command: "cat > f <<'EOF'\nnode ~/.claude/scripts/open-work.mjs add \"Zac said ship it\"\nEOF" } });
    assert.equal(heredoc.stdout, '', 'a script that only contains the text is not a writer call');
    assert.equal(gate(home, { tool_name: 'Bash', session_id: SID, tool_input: { command: 'node ~/.claude/scripts/open-work.mjs add "Zac picked B"' } }, { ZAC_WORDS_GATE: 'off' }).stdout, '', 'kill switch');
    assert.equal(spawnSync(process.execPath, [path.join(home, 'hooks', 'zac-words-gate.cjs')], { input: 'not json', encoding: 'utf8', env: env(home) }).stdout, '', 'fails open');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('spec save (installed copy): a verbatim line is sealed, a paraphrase and an unmarked save are refused, edits after sealing fail the check', () => {
  const home = install();
  try {
    const sb = (args) => spawnSync(process.execPath, [path.join(home, 'scripts', 'spec-brief.mjs'), ...args], { encoding: 'utf8', env: env(home) });
    assert.equal(sb(['save', 'p1', '--text', 'login streak only', '--where', S8]).status, 1);
    assert.equal(sb(['save', 'p1', '--text', 'Zac said login streak only']).status, 2);
    const saved = sb(['save', 'p1', '--text', TYPED, '--where', S8]);
    assert.equal(saved.status, 0, saved.stderr);
    const file = saved.stdout.trim();
    const sealed = fs.readFileSync(file, 'utf8');
    assert.match(sealed, /^<!-- zac-words: aaaa1111 body=[0-9a-f]{8} -->/);
    const brief = path.join(home, 'brief.md');
    const body = (src) => `## Spec (verbatim)\nSpec source: ${src.replace(/\\/g, '/')}\n> The streak counts logins only\n\n## Must-be-true (from the spec)\n- [ ] the streak counts logins only\n`;
    fs.writeFileSync(brief, body(file));
    assert.equal(sb(['check', brief, '--require-receipt']).status, 0);
    fs.writeFileSync(file, sealed.replace('logins only', 'logins only, plus level finishes'));
    const tampered = sb(['check', brief]);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stdout + tampered.stderr, /no longer matches Zac's typed words/);
    const unverified = sb(['save', 'p2', '--text', 'a summary of the thread', '--unverified', 'coordinator summary of the thread, not typed words']);
    assert.equal(unverified.status, 0, unverified.stderr);
    assert.match(fs.readFileSync(unverified.stdout.trim(), 'utf8'), /UNVERIFIED-SPEC/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the rule page documents the commands, both replays and what is not covered', () => {
  const page = fs.readFileSync(path.join(root, 'docs', 'ZAC_WORDS.md'), 'utf8');
  for (const needle of ['zac-words.mjs', 'cite --quote', 'Ship paused', 'logins only', 'Card answer (not his typed words)', 'Not covered yet', 'UNVERIFIED-SPEC']) assert.ok(page.includes(needle), needle);
});
