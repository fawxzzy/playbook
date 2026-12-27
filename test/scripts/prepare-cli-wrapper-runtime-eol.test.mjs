import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Regression: the runtime snapshot is committed LF (.gitattributes `text eol=lf`), but tsc on Windows emits CRLF.
// prepare-cli-wrapper-runtime.mjs must write LF so builds do not leave tracked files dirty.
test('prepare-cli-wrapper-runtime writes LF for mixed CRLF input and leaves binaries alone', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-prep-runtime-'));
  try {
    const script = fs.readFileSync(new URL('../../scripts/prepare-cli-wrapper-runtime.mjs', import.meta.url), 'utf8');
    fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(root, 'scripts', 'prepare-cli-wrapper-runtime.mjs'), script);
    for (const name of ['cli', 'core', 'engine', 'node']) {
      const pkgDir = path.join(root, 'packages', name);
      fs.mkdirSync(path.join(pkgDir, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: `@fake/${name}`, version: '0.0.0', type: 'module' }));
      fs.writeFileSync(path.join(pkgDir, 'dist', 'index.js'), 'a\nconst t = `x\r\ny`;\r\n');
    }
    fs.writeFileSync(path.join(root, 'packages', 'cli', 'dist', 'bin.dat'), Buffer.from([0, 0x0d, 0x0a, 1]));

    const out = path.join(root, 'out');
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'prepare-cli-wrapper-runtime.mjs'), '--out', out], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);

    assert.equal(fs.readFileSync(path.join(out, 'index.js'), 'utf8'), 'a\nconst t = `x\ny`;\n');
    assert.deepEqual([...fs.readFileSync(path.join(out, 'bin.dat'))], [0, 0x0d, 0x0a, 1]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
