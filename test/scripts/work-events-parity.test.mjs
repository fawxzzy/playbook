import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeProjection, diffProjection, readFixture, reasonCode } from '../../scripts/work-events-parity.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../../scripts/work-events-parity.mjs');

const run = (args) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [script, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (error) {
    return { code: error.status, out: String(error.stdout || '') };
  }
};

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'we-parity-'));

test('maps every Claude judgeClass reason text to the engine reason code', () => {
  assert.equal(reasonCode('pending', 'judgement window ends 2027-01-03'), 'window-open');
  assert.equal(reasonCode('expire', 'too few PRs to judge (2 before, 1 after)'), 'too-few-prs');
  assert.equal(reasonCode('expire', 'too few PRs in signal-covered days (7 in 7d before, 14 in 14d after)'), 'too-few-covered-prs');
  assert.equal(reasonCode('expire', 'no baseline occurrences to compare against'), 'no-baseline');
  assert.equal(reasonCode('renew', 'rate per PR down 71%'), 'dropped');
  assert.equal(reasonCode('expire', 'rate per PR up 58%'), 'not-dropped');
  assert.equal(reasonCode('expire', 'rate per PR down only 20%'), 'not-dropped');
  assert.equal(reasonCode('expire', 'no admission date'), 'no-admission-date');
  assert.match(reasonCode('expire', 'something new'), /^unmapped:/);
});

test('reports SKIP and exits 0 when the Claude-side lib is not on this machine (CI)', () => {
  const r = run(['--claude-lib', path.join(tmp(), 'missing.cjs'), '--json']);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.out).status, 'SKIP');
});

test('fails with a diff when the lib output drifts from expected.json', () => {
  const dir = tmp();
  const lib = path.join(dir, 'drifted-lib.cjs');
  // a lib that clusters nothing and judges everything pending: every case must differ
  fs.writeFileSync(
    lib,
    "module.exports = { OCCURRENCE_SOURCES: new Set(['closeout-lesson','ci-cause','pr-gate','review-finding','session-signal']), cluster: () => [], judgeClass: () => ({ verdict: 'pending', reason: 'judgement window ends x', baseline: { hits: 0, prs: 0, rate: 0, signalHits: 0, coveredPrs: 0, coveredDays: 0 }, after: { hits: 0, prs: 0, rate: 0, signalHits: 0, coveredPrs: 0, coveredDays: 0 }, change: null }) };\n"
  );
  const r = run(['--claude-lib', lib, '--json']);
  assert.equal(r.code, 1);
  const result = JSON.parse(r.out);
  assert.equal(result.status, 'FAIL');
  assert.ok(result.diff.length > 0);
});

test('the committed expected.json is internally consistent with the fixture cases', () => {
  const fixture = readFixture();
  const expected = JSON.parse(fs.readFileSync(path.resolve(here, '../../packages/engine/test/fixtures/work-events-parity/expected.json'), 'utf8'));
  assert.deepEqual(expected.clusters.map((c) => c.id), fixture.cases.cluster.map((c) => c.id));
  assert.equal(expected.judgements.length, fixture.cases.judge.nows.length * fixture.cases.judge.admissions.length);
  assert.deepEqual(diffProjection({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }), ['$.a.1.b: expected 2 got 3']);
  assert.equal(typeof claudeProjection, 'function');
});
