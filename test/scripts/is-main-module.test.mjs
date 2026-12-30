import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainModule } from '../../scripts/is-main-module.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const scriptsDir = path.join(root, 'scripts');

const linkedRealpath = (linkDir, realDir) => (filePath) => (filePath.startsWith(linkDir) ? realDir + filePath.slice(linkDir.length) : filePath);

test('isMainModule matches the started script through a junction or symlink', () => {
  const realDir = path.resolve('/real/checkout/scripts');
  const linkDir = path.resolve('/linked/scripts');
  const moduleUrl = pathToFileURL(path.join(realDir, 'tool.mjs')).href;
  const realpath = linkedRealpath(linkDir, realDir);
  assert.equal(isMainModule(moduleUrl, path.join(linkDir, 'tool.mjs'), realpath), true);
  assert.equal(isMainModule(moduleUrl, path.join(realDir, 'tool.mjs'), realpath), true);
});

test('isMainModule is false for another script, a missing argv[1] and an import', () => {
  const realDir = path.resolve('/real/checkout/scripts');
  const moduleUrl = pathToFileURL(path.join(realDir, 'tool.mjs')).href;
  const identity = (filePath) => filePath;
  assert.equal(isMainModule(moduleUrl, path.join(realDir, 'other.mjs'), identity), false);
  assert.equal(isMainModule(moduleUrl, undefined, identity), false);
  assert.equal(isMainModule(moduleUrl, '', identity), false);
});

test('isMainModule falls back to the resolved path when realpath fails', () => {
  const missing = path.resolve('/no/such/dir/tool.mjs');
  const failing = () => {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  };
  assert.equal(isMainModule(pathToFileURL(missing).href, missing, failing), true);
});

// The old guard compared path.resolve(argv[1]) with the real module path, so through a junction the script printed nothing and exited 0.
test('a script started through a junction to scripts/ still runs its main block', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-main-guard-'));
  const linkDir = path.join(tempDir, 'scripts-link');
  try {
    fs.symlinkSync(scriptsDir, linkDir, 'junction');
    const output = execFileSync(process.execPath, [path.join(linkDir, 'validate-doctrine-registry.mjs')], { encoding: 'utf8' });
    assert.match(output, /Doctrine registry valid/);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// core-reuse-check.mjs is the one script exempt from the "use scripts/is-main-module.mjs" rule below: consumers vendor it
// ALONE, so it cannot import a sibling and carries the same real-path comparison inline. The exemption is earned, not
// assumed: this proves the inline copy still runs its main block through a junction when copied by itself, and that
// the file really has no relative import (if it gains one, the inline stops being necessary and the exemption must go).
test('the vendored-alone core-reuse-check.mjs inlines the real-path guard and runs through a junction', () => {
  const source = fs.readFileSync(path.join(scriptsDir, 'core-reuse-check.mjs'), 'utf8');
  assert.doesNotMatch(source, /^\s*(?:import|export)\b[^'"\n]*from\s+['"]\.{1,2}\//m, 'a relative import would let it use is-main-module.mjs');
  assert.match(source, /realpathSync\.native/, 'inline guard compares real paths');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-vendored-main-'));
  const aloneDir = path.join(tempDir, 'vendored');
  const linkDir = path.join(tempDir, 'vendored-link');
  try {
    fs.mkdirSync(aloneDir);
    fs.copyFileSync(path.join(scriptsDir, 'core-reuse-check.mjs'), path.join(aloneDir, 'core-reuse-check.mjs'));
    fs.symlinkSync(aloneDir, linkDir, 'junction');
    const run = (script) => execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
    assert.match(run(path.join(aloneDir, 'core-reuse-check.mjs')), /Usage: node core-reuse-check\.mjs/);
    assert.match(run(path.join(linkDir, 'core-reuse-check.mjs')), /Usage: node core-reuse-check\.mjs/, 'main block must run through a junction');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// demo-refresh.mjs keeps the guard only inside the template it writes into the demo repo, which cannot import this helper.
test('no script compares process.argv[1] with its own path directly', () => {
  const listScripts = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listScripts(entryPath);
      return /\.(?:mjs|cjs|js)$/.test(entry.name) ? [entryPath] : [];
    });
  const offenders = listScripts(scriptsDir)
    .filter((file) => path.basename(file) !== 'is-main-module.mjs')
    // core-reuse-check.mjs is vendored alone into other repos, so it carries the same real-path comparison inline
    // (proved by the vendored-alone junction test above).
    .filter((file) => path.basename(file) !== 'core-reuse-check.mjs')
    .filter((file) => {
      const source = fs.readFileSync(file, 'utf8');
      return source.includes('process.argv[1]') && !/from '(?:\.\.?\/)+is-main-module\.mjs'/.test(source);
    })
    .map((file) => path.relative(scriptsDir, file));
  assert.deepEqual(offenders, [], 'use isMainModule(import.meta.url) from scripts/is-main-module.mjs');
});
