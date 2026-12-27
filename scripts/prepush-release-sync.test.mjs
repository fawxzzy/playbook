import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { changedBySync, parsePorcelain, runPrepushReleaseSync } from './prepush-release-sync.mjs';

const makeExec = ({ checks, syncStatus = 0, statuses }) => {
  const calls = [];
  let checkIndex = 0;
  let statusIndex = 0;
  const exec = (command, args) => {
    calls.push([command, ...args].join(' '));
    if (args.includes('--check')) return { status: checks[Math.min(checkIndex++, checks.length - 1)], stdout: '', stderr: '' };
    if (args[0] === 'status') return { status: 0, stdout: statuses[Math.min(statusIndex++, statuses.length - 1)], stderr: '' };
    if (args.includes('sync')) return { status: syncStatus, stdout: 'sync out', stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  return { exec, calls };
};
const quiet = () => {
  const lines = [];
  return { log: (line) => lines.push(line), lines };
};

test('no drift: exits 0 and touches nothing', () => {
  const { exec, calls } = makeExec({ checks: [0], statuses: [''] });
  const out = quiet();
  assert.equal(runPrepushReleaseSync({ exec, env: {}, log: out.log }), 0);
  assert.deepEqual(calls, ['pnpm playbook release sync --check']);
});

test('drift: runs sync, stages only the files sync changed, stops the push, never commits or pushes', () => {
  const { exec, calls } = makeExec({
    checks: [1, 0],
    statuses: [' M src/user-edit.ts\n', ' M src/user-edit.ts\n M packages/cli/package.json\n M docs/CHANGELOG.md\n'],
  });
  const out = quiet();
  assert.equal(runPrepushReleaseSync({ exec, env: {}, log: out.log }), 1);
  assert.ok(calls.includes('pnpm playbook release sync'));
  assert.ok(calls.includes('git add -- docs/CHANGELOG.md packages/cli/package.json'));
  assert.ok(!calls.some((call) => /git (commit|push)/.test(call)));
  assert.match(out.lines.join('\n'), /Push stopped on purpose/);
});

test('drift that sync cannot clear: exit 1, says nothing was committed', () => {
  const { exec } = makeExec({ checks: [1, 1], syncStatus: 1, statuses: [''] });
  const out = quiet();
  assert.equal(runPrepushReleaseSync({ exec, env: {}, log: out.log }), 1);
  assert.match(out.lines.join('\n'), /could not clear the drift/);
});

test('PLAYBOOK_PREPUSH_AUTOSYNC=0: check only, no sync, no git', () => {
  const { exec, calls } = makeExec({ checks: [1], statuses: [''] });
  const out = quiet();
  assert.equal(runPrepushReleaseSync({ exec, env: { PLAYBOOK_PREPUSH_AUTOSYNC: '0' }, log: out.log }), 1);
  assert.deepEqual(calls, ['pnpm playbook release sync --check']);
});

test('porcelain parsing: renames, quotes, and unchanged-line detection', () => {
  const before = parsePorcelain(' M a.txt\n');
  const after = parsePorcelain('M  a.txt\n M b.txt\nR  old -> new.txt\n');
  assert.deepEqual(changedBySync(before, after), ['a.txt', 'b.txt', 'new.txt']);
});

test('.husky/pre-push delegates to the script', () => {
  const hook = fs.readFileSync('.husky/pre-push', 'utf8');
  assert.match(hook, /scripts\/prepush-release-sync\.mjs/);
});
