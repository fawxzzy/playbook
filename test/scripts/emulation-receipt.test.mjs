import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_EMULATION_RECEIPT_PATH,
  EMULATION_RECEIPT_SCHEMA,
  EmulationReceiptInputError,
  buildEmulationReceipt,
  hashFile,
  resolveAppSha,
  writeEmulationReceipt
} from '../../scripts/emulation-receipt.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CATEGORIES = ['iphone-small', 'iphone-large', 'ipad', 'android', 'desktop', 'safari-webkit', 'standalone'];
const APP_SHA = 'c'.repeat(40);

const makeRepo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-emulation-writer-'));
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'shots', 'home.png'), 'png-bytes');
  return dir;
};

const results = (dir, overrides = {}) => ({
  repoRoot: dir,
  appSha: APP_SHA,
  manifest: 'docs\\emulation-harness.json',
  devices: CATEGORIES.map((category) => ({ name: `d ${category}`, category, engine: category === 'safari-webkit' ? 'webkit' : 'chromium', passed: true })),
  scenarios: ['home'],
  screenshots: ['shots/home.png'],
  cls: { value: 0.02, budget: 0.1 },
  consoleErrors: 0,
  now: '2026-12-28T12:00:00Z',
  ...overrides
});

test('builds a green receipt with hashed screenshots, normalized paths and exitStatus 0', () => {
  const dir = makeRepo();
  const receipt = buildEmulationReceipt(results(dir));
  assert.equal(receipt.schema, EMULATION_RECEIPT_SCHEMA);
  assert.equal(receipt.appSha, APP_SHA);
  assert.equal(receipt.manifest, 'docs/emulation-harness.json');
  assert.equal(receipt.createdAt, '2026-12-28T12:00:00.000Z');
  assert.deepEqual(receipt.screenshots, [{ path: 'shots/home.png', sha256: hashFile(path.join(dir, 'shots', 'home.png')) }]);
  assert.deepEqual(receipt.cls, { value: 0.02, budget: 0.1, passed: true });
  assert.equal(receipt.exitStatus, 0);
});

test('red results still produce a receipt, with exitStatus 1 and the real reason recorded', () => {
  const dir = makeRepo();
  assert.equal(buildEmulationReceipt(results(dir, { cls: { value: 0.5, budget: 0.1 } })).exitStatus, 1);
  assert.equal(buildEmulationReceipt(results(dir, { cls: { value: 0.5, budget: 0.1 } })).cls.passed, false);
  assert.equal(buildEmulationReceipt(results(dir, { consoleErrors: 3 })).exitStatus, 1);
  const failedDevice = results(dir);
  failedDevice.devices[0].passed = false;
  assert.equal(buildEmulationReceipt(failedDevice).exitStatus, 1);
});

test('untrustworthy input throws one error listing every problem and writes nothing', () => {
  const dir = makeRepo();
  const out = path.join(dir, 'out', 'r.json');
  assert.throws(
    () =>
      writeEmulationReceipt(
        results(dir, { appSha: 'abc', screenshots: ['shots/missing.png', '../escape.png'], devices: [], consoleErrors: 'x', outPath: out, cls: { value: 'a', budget: 1 } })
      ),
    (error) => {
      assert.ok(error instanceof EmulationReceiptInputError);
      const text = error.problems.join('\n');
      for (const needle of ['appSha', 'does not exist', 'outside the repo', 'devices must', 'consoleErrors', 'cls.value']) assert.match(text, new RegExp(needle));
      return true;
    }
  );
  assert.equal(fs.existsSync(out), false);
});

test('writes LF JSON to the default path and the engine contract accepts it', async () => {
  const dir = makeRepo();
  const { receipt, outPath } = writeEmulationReceipt(results(dir));
  assert.equal(outPath, path.join(dir, DEFAULT_EMULATION_RECEIPT_PATH));
  const text = fs.readFileSync(outPath, 'utf8');
  assert.ok(text.endsWith('}\n') && !text.includes('\r'));
  assert.deepEqual(JSON.parse(text), receipt);

  // Drift guard: the standalone writer and the engine's validator must agree on the contract.
  const engine = await import(pathToFileURL(path.join(root, 'packages/engine/dist/verify/emulationReceipt.js')).href);
  assert.equal(engine.EMULATION_RECEIPT_SCHEMA, EMULATION_RECEIPT_SCHEMA);
  assert.equal(engine.DEFAULT_EMULATION_RECEIPT_PATH, DEFAULT_EMULATION_RECEIPT_PATH);
  assert.deepEqual(engine.parseEmulationReceipt(JSON.parse(text)).issues, []);
});

test('the schema file lists exactly the fields the writer emits', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'packages/contracts/src/emulation-receipt.schema.json'), 'utf8'));
  const receipt = buildEmulationReceipt(results(makeRepo()));
  assert.deepEqual([...schema.required].sort(), Object.keys(receipt).sort());
  assert.equal(schema.properties.schema.const, EMULATION_RECEIPT_SCHEMA);
  assert.deepEqual(Object.keys(schema.properties.devices.items.properties).sort(), Object.keys(receipt.devices[0]).sort());
  assert.deepEqual(Object.keys(schema.properties.cls.properties).sort(), Object.keys(receipt.cls).sort());
  assert.deepEqual(Object.keys(schema.properties.screenshots.items.properties).sort(), Object.keys(receipt.screenshots[0]).sort());
});

test('resolveAppSha reads the full HEAD sha of a git checkout and throws outside one', () => {
  const dir = makeRepo();
  assert.throws(() => resolveAppSha(dir));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
  assert.equal(resolveAppSha(dir), git('rev-parse', 'HEAD'));
  assert.equal(buildEmulationReceipt(results(dir, { appSha: undefined })).appSha, git('rev-parse', 'HEAD'));
});
