#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpawnPlan } from './windows-spawn.mjs';
import { isMainModule } from './is-main-module.mjs';
import { SUBPROCESS_MAX_BUFFER } from './subprocess-max-buffer.mjs';

// Pre-push release sync (called by .husky/pre-push).
//   no drift             -> exit 0
//   drift                -> run `release sync`, stage ONLY the files that run changed, exit 1 so the push stops
//                           and the staged result can be committed (a hook cannot add a commit to a push in flight)
//   sync cannot fix it   -> exit 1 with the sync output
//   node_modules or packages/cli/dist missing (fresh worktree) -> exit 1 with an install/build hint, never a fake drift message
//   PLAYBOOK_PREPUSH_AUTOSYNC=0 -> check only, never touches the tree (the previous fail-closed behaviour)
// It never commits and never pushes.

const run = (command, args) => {
  const plan = createSpawnPlan(command === 'node' ? process.execPath : command, args);
  const result = spawnSync(plan.file, plan.args, { encoding: 'utf8', maxBuffer: SUBPROCESS_MAX_BUFFER, ...plan.options });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};

// `git status --porcelain` as path -> status line, so "changed by sync" = a path whose line is new or different.
export const parsePorcelain = (text) => {
  const entries = new Map();
  for (const line of text.split('\n')) {
    if (line.length < 4) continue;
    const file = line.slice(3).replace(/^.* -> /, '').replace(/^"(.*)"$/, '$1');
    entries.set(file, line);
  }
  return entries;
};

export const changedBySync = (before, after) => [...after.entries()].filter(([file, line]) => before.get(file) !== line).map(([file]) => file).sort();

export const DEPS_MISSING_HINT = 'Dependencies are not installed/built in this checkout: run pnpm install && pnpm -r build, then push again.';

// The check cannot run at all without installed deps and a built CLI; report that instead of pretending it is drift.
export const depsMissing = (root, exists = existsSync) => !exists(path.join(root, 'node_modules')) || !exists(path.join(root, 'packages', 'cli', 'dist', 'main.js'));

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const runPrepushReleaseSync = ({ exec = run, env = process.env, log = console.log, root = defaultRoot, exists = existsSync } = {}) => {
  const check = () => exec('pnpm', ['playbook', 'release', 'sync', '--check']);
  log('Checking release sync...');
  if (depsMissing(root, exists)) {
    log(DEPS_MISSING_HINT);
    return 1;
  }
  const first = check();
  if (first.status === 0) {
    log('Release sync valid.');
    return 0;
  }
  if (env.PLAYBOOK_PREPUSH_AUTOSYNC === '0') {
    log(first.stdout + first.stderr);
    log('Release drift detected (auto-sync disabled by PLAYBOOK_PREPUSH_AUTOSYNC=0). Run: pnpm playbook release sync');
    return 1;
  }

  log('Release drift detected. Running: pnpm playbook release sync');
  const before = parsePorcelain(exec('git', ['status', '--porcelain', '--untracked-files=no']).stdout);
  const sync = exec('pnpm', ['playbook', 'release', 'sync']);
  const after = parsePorcelain(exec('git', ['status', '--porcelain', '--untracked-files=no']).stdout);
  const files = changedBySync(before, after);
  if (files.length > 0) exec('git', ['add', '--', ...files]);

  if (sync.status !== 0 || check().status !== 0) {
    log(sync.stdout + sync.stderr);
    log('Release sync could not clear the drift. Push stopped; nothing was committed.');
    if (files.length > 0) log(`Staged: ${files.join(', ')}`);
    return 1;
  }

  log('');
  log(`Release sync applied and staged (${files.length} file${files.length === 1 ? '' : 's'}):`);
  for (const file of files) log(`  ${file}`);
  log('Push stopped on purpose: the sync result is not in the commits being pushed.');
  log('Next: git commit -m "chore: release sync"   then   git push');
  return 1;
};

if (isMainModule(import.meta.url)) {
  process.exit(runPrepushReleaseSync());
}
