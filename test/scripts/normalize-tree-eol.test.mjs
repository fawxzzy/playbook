import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeTreeToLf } from '../../scripts/normalize-tree-eol.mjs';

test('normalizeTreeToLf rewrites CRLF in text files, skips binaries and node_modules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-eol-'));
  try {
    fs.mkdirSync(path.join(dir, 'commands'));
    fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'commands', 'ask.js'), 'a\nconst h = `x\r\ny`;\r\n');
    fs.writeFileSync(path.join(dir, 'lf.md'), 'a\nb\n');
    fs.writeFileSync(path.join(dir, 'bin.dat'), Buffer.from([0, 0x0d, 0x0a, 1]));
    fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'i.js'), 'a\r\nb\r\n');

    const changed = normalizeTreeToLf(dir);

    assert.deepEqual(changed, [path.join(dir, 'commands', 'ask.js')]);
    assert.equal(fs.readFileSync(path.join(dir, 'commands', 'ask.js'), 'utf8'), 'a\nconst h = `x\ny`;\n');
    assert.equal(fs.readFileSync(path.join(dir, 'lf.md'), 'utf8'), 'a\nb\n');
    assert.deepEqual([...fs.readFileSync(path.join(dir, 'bin.dat'))], [0, 0x0d, 0x0a, 1]);
    assert.equal(fs.readFileSync(path.join(dir, 'node_modules', 'x', 'i.js'), 'utf8'), 'a\r\nb\r\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('prepare-cli-wrapper-runtime normalizes its output to LF', () => {
  const source = fs.readFileSync(new URL('../../scripts/prepare-cli-wrapper-runtime.mjs', import.meta.url), 'utf8');
  assert.match(source, /normalizeTreeToLf\(wrapperRuntimeDir\)/);
});
