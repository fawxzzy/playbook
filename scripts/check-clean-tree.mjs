#!/usr/bin/env node
// Fails when the working tree is dirty after build + test + agents:update.
// Catches a generated path that gets rewritten on every run (for example CRLF/LF drift under
// Windows autocrlf, the PR #96 class: 176 dirty entries) before it lands as a noisy status.
// Usage: node scripts/check-clean-tree.mjs [--allow <glob>]... [--cwd <dir>]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUBPROCESS_MAX_BUFFER } from './subprocess-max-buffer.mjs';

// Paths that may legitimately differ. Keep this empty unless a tracked path is rewritten by design.
export const DEFAULT_ALLOW = [];

const globToRegExp = (glob) => {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`);
};

export const parsePorcelain = (output) =>
  output
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 3)
    .map((line) => {
      const status = line.slice(0, 2);
      let file = line.slice(3);
      const arrow = file.indexOf(' -> ');
      if (arrow !== -1) file = file.slice(arrow + 4);
      if (file.startsWith('"') && file.endsWith('"')) file = file.slice(1, -1);
      return { status, path: file };
    });

export const findDirtyEntries = (porcelain, allow = DEFAULT_ALLOW) => {
  const matchers = allow.map(globToRegExp);
  return parsePorcelain(porcelain).filter((entry) => !matchers.some((re) => re.test(entry.path)));
};

export const formatFailure = (entries, eolOnly = new Set()) => {
  const lines = [`[check-clean-tree] FAIL: ${entries.length} dirty path(s) after build/test. A generated path is being rewritten.`];
  for (const entry of entries.slice(0, 50)) {
    lines.push(`  ${entry.status} ${entry.path}${eolOnly.has(entry.path) ? '  (line endings only)' : ''}`);
  }
  if (entries.length > 50) lines.push(`  ... and ${entries.length - 50} more`);
  if (eolOnly.size > 0) {
    lines.push('Line-ending drift (CRLF/LF) fix: pin the path in .gitattributes, for example:');
    const dirs = new Set([...eolOnly].map((p) => (p.includes('/') ? `${p.slice(0, p.lastIndexOf('/'))}/**` : p)));
    for (const pattern of [...dirs].slice(0, 10)) lines.push(`  ${pattern} text eol=lf`);
    lines.push('Then run: git add --renormalize .');
  } else {
    lines.push('If the path is generated and must be committed, regenerate and commit it. If it is rewritten on every run, fix the generator.');
    lines.push('If only line endings differ, add a .gitattributes line such as: <path> text eol=lf');
  }
  lines.push('A path that is expected to differ can be allow-listed with --allow <glob> (or DEFAULT_ALLOW in scripts/check-clean-tree.mjs).');
  return lines.join('\n');
};

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: SUBPROCESS_MAX_BUFFER });

export const run = (argv, cwd = process.cwd()) => {
  const allow = [...DEFAULT_ALLOW];
  let dir = cwd;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--allow' && argv[i + 1]) allow.push(argv[++i]);
    else if (argv[i] === '--cwd' && argv[i + 1]) dir = path.resolve(argv[++i]);
  }
  const status = git(['status', '--porcelain', '--untracked-files=all'], dir);
  if (status.status !== 0) {
    console.error(`[check-clean-tree] git status failed: ${(status.stderr || '').trim()}`);
    return 2;
  }
  const dirty = findDirtyEntries(status.stdout, allow);
  if (dirty.length === 0) {
    console.log('[check-clean-tree] pass');
    return 0;
  }
  const eolOnly = new Set();
  for (const entry of dirty) {
    if (entry.status.includes('M') && git(['diff', '--ignore-cr-at-eol', '--quiet', '--', entry.path], dir).status === 0) {
      eolOnly.add(entry.path);
    }
  }
  console.error(formatFailure(dirty, eolOnly));
  return 1;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(run(process.argv.slice(2)));
}
