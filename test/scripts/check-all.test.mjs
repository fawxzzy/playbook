import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHECK_ALL_GATES, formatSummary, selectGates } from '../../scripts/check-all.mjs';

const rootScripts = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).scripts;

test('check:all is wired as a root script', () => {
  assert.equal(rootScripts['check:all'], 'node scripts/check-all.mjs');
});

// The gap this closes: a gate list that ran `pnpm -r test` never ran test/scripts/*.test.mjs.
test('check:all runs the ROOT test script, which runs the root script tests', () => {
  const testGate = CHECK_ALL_GATES.find((gate) => gate.name === 'test');
  assert.deepEqual(testGate?.args, ['run', 'test']);
  assert.equal(rootScripts.test, 'node scripts/run-tests.mjs');
  assert.match(fs.readFileSync(path.resolve('scripts/run-tests.mjs'), 'utf8'), /dir: \['test', 'scripts'\], suffix: '\.test\.mjs'/);
  assert.ok(!CHECK_ALL_GATES.some((gate) => gate.args.includes('-r') && gate.args.includes('test')), 'no gate may swap in pnpm -r test');
});

test('every `pnpm run <script>` gate names a script that exists, and build runs first', () => {
  for (const gate of CHECK_ALL_GATES.filter((entry) => entry.args[0] === 'run')) {
    assert.ok(rootScripts[gate.args[1]], `missing root script ${gate.args[1]} for gate ${gate.name}`);
  }
  assert.equal(CHECK_ALL_GATES[0].name, 'build');
  assert.equal(new Set(CHECK_ALL_GATES.map((gate) => gate.name)).size, CHECK_ALL_GATES.length);
});

test('selectGates keeps order and rejects unknown names', () => {
  assert.deepEqual(selectGates(CHECK_ALL_GATES, 'verify,build').map((gate) => gate.name), ['build', 'verify']);
  assert.throws(() => selectGates(CHECK_ALL_GATES, 'nope'), /unknown gate\(s\) nope/);
  assert.equal(selectGates(CHECK_ALL_GATES, undefined), CHECK_ALL_GATES);
});

test('formatSummary lists every gate and names the failures', () => {
  const summary = formatSummary([
    { name: 'build', status: 0, seconds: 3 },
    { name: 'test', status: 1, seconds: 40 }
  ]);
  assert.match(summary, /^PASS {2}build {2}3s$/m);
  assert.match(summary, /^FAIL {2}test {3}40s$/m);
  assert.match(summary, /check:all: FAILED test$/);
});
