import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { findDirtyEntries, formatFailure, formatStatOnlyWarning, parsePorcelain, run, splitStatOnly } from '../../scripts/check-clean-tree.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

const makeRepo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-clean-tree-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false');
  fs.mkdirSync(path.join(dir, 'gen'));
  fs.writeFileSync(path.join(dir, 'gen', 'a.json'), '{\n  "a": 1\n}\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
};

const quiet = (fn) => {
  const out = console.log;
  const err = console.error;
  const logs = [];
  console.log = (m) => logs.push(m);
  console.error = (m) => logs.push(m);
  try {
    return { code: fn(), logs };
  } finally {
    console.log = out;
    console.error = err;
  }
};

test('parsePorcelain reads modified, untracked and renamed entries', () => {
  const entries = parsePorcelain(' M a/b.json\n?? new.txt\nR  old.txt -> moved.txt\n');
  assert.deepEqual(entries.map((e) => e.path), ['a/b.json', 'new.txt', 'moved.txt']);
});

test('findDirtyEntries honours the allow-list globs', () => {
  const porcelain = ' M gen/a.json\n?? tmp/x.log\n?? tmp/deep/y.log\n';
  assert.equal(findDirtyEntries(porcelain, []).length, 3);
  assert.deepEqual(findDirtyEntries(porcelain, ['tmp/**']).map((e) => e.path), ['gen/a.json']);
  assert.equal(findDirtyEntries(porcelain, ['tmp/*']).length, 2);
});

test('clean tree passes', () => {
  const dir = makeRepo();
  const { code, logs } = quiet(() => run([], dir));
  assert.equal(code, 0);
  assert.match(logs.join('\n'), /pass/);
});

test('dirty tree fails, lists the path and suggests a .gitattributes line for EOL drift', () => {
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, 'gen', 'a.json'), '{\r\n  "a": 1\r\n}\r\n');
  fs.writeFileSync(path.join(dir, 'untracked.txt'), 'x');
  const { code, logs } = quiet(() => run([], dir));
  assert.equal(code, 1);
  const text = logs.join('\n');
  assert.match(text, /gen\/a\.json/);
  assert.match(text, /line endings only/);
  assert.match(text, /gen\/\*\* text eol=lf/);
  assert.match(text, /untracked\.txt/);
});

test('allow-list lets expected paths through and still fails on others', () => {
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, 'gen', 'a.json'), '{"a":2}\n');
  assert.equal(quiet(() => run(['--allow', 'gen/**'], dir)).code, 0);
  fs.writeFileSync(path.join(dir, 'other.txt'), 'x');
  assert.equal(quiet(() => run(['--allow', 'gen/**'], dir)).code, 1);
});

test('formatFailure without EOL-only entries points at the generator', () => {
  const text = formatFailure([{ status: ' M', path: 'x.json' }]);
  assert.match(text, /fix the generator/);
  assert.match(text, /text eol=lf/);
});

test('splitStatOnly separates M entries with an empty diff from real changes and untracked files', () => {
  const entries = [
    { status: ' M', path: 'stat.json' },
    { status: ' M', path: 'real.json' },
    { status: '??', path: 'new.txt' },
    { status: 'A ', path: 'added.txt' },
  ];
  const { statOnly, dirty } = splitStatOnly(entries, (e) => e.path === 'stat.json' || e.path === 'new.txt');
  assert.deepEqual(statOnly.map((e) => e.path), ['stat.json']);
  assert.deepEqual(dirty.map((e) => e.path), ['real.json', 'new.txt', 'added.txt']);
});

test('formatStatOnlyWarning names the paths and the refresh hints', () => {
  const text = formatStatOnlyWarning([{ status: ' M', path: 'stat.json' }]);
  assert.match(text, /WARN/);
  assert.match(text, /stat\.json/);
  assert.match(text, /git add -u/);
  assert.match(text, /git update-index --refresh/);
});

test('a touched-only file (mtime change, same content) passes cleanly, and a real edit still fails', () => {
  const dir = makeRepo();
  const file = path.join(dir, 'gen', 'a.json');
  const future = new Date(Date.now() + 60000);
  fs.utimesSync(file, future, future);
  assert.equal(quiet(() => run([], dir)).code, 0);
  fs.writeFileSync(file, '{"a":2}\n');
  assert.equal(quiet(() => run([], dir)).code, 1);
});
