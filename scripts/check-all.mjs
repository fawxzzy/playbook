#!/usr/bin/env node
// `pnpm check:all`: every pre-PR gate in one command, run one at a time. Unlike `pnpm verify:local` it does not stop at
// the first red gate: it runs them all and prints one line per gate (pass/fail and seconds), then exits 1 if any failed.
// Why: a hand-picked gate list ran `pnpm -r test` and missed the root script tests (test/scripts/*.test.mjs), which only
// the ROOT `pnpm test` runs; an invisible-character test then went red in CI (2026-12-28).
// Usage: pnpm check:all [-- --only <name,name>] [-- --list]
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createSpawnPlan } from './windows-spawn.mjs';

/** Order matters: build first (later gates read the built CLI), the root test before the slower doc/release gates. */
export const CHECK_ALL_GATES = [
  { name: 'build', command: 'pnpm', args: ['run', 'build'] },
  { name: 'lint', command: 'pnpm', args: ['run', 'lint'] },
  { name: 'check:tests', command: 'pnpm', args: ['run', 'check:tests'] },
  // ROOT test: contracts:check, typecheck:tests, test/scripts/*.test.mjs, .github/scripts/*.test.cjs, then pnpm -r test.
  { name: 'test', command: 'pnpm', args: ['run', 'test'] },
  { name: 'check:cli-wrapper-runtime', command: 'pnpm', args: ['run', 'check:cli-wrapper-runtime'] },
  { name: 'agents:check', command: 'pnpm', args: ['run', 'agents:check'] },
  { name: 'docs-audit', command: 'pnpm', args: ['playbook', 'docs', 'audit', '--ci', '--json'] },
  { name: 'check:doc-links', command: 'pnpm', args: ['run', 'check:doc-links'] },
  { name: 'validate:roadmap', command: 'pnpm', args: ['run', 'validate:roadmap'] },
  { name: 'board:export:check', command: 'pnpm', args: ['run', 'board:export:check'] },
  { name: 'verify', command: 'pnpm', args: ['playbook', 'verify', '--json'] },
  { name: 'release-sync', command: 'pnpm', args: ['playbook', 'release', 'sync', '--check'] },
  { name: 'changelog', command: 'pnpm', args: ['playbook', 'changelog', 'validate', '--base', 'origin/main', '--head', 'HEAD', '--json'] }
];

export const selectGates = (gates, only) => {
  if (!only) return gates;
  const wanted = new Set(only.split(',').map((name) => name.trim()).filter(Boolean));
  const unknown = [...wanted].filter((name) => !gates.some((gate) => gate.name === name));
  if (unknown.length > 0) throw new Error(`check:all: unknown gate(s) ${unknown.join(', ')}; known: ${gates.map((gate) => gate.name).join(', ')}`);
  return gates.filter((gate) => wanted.has(gate.name));
};

export const formatSummary = (results) => {
  const width = Math.max(...results.map((result) => result.name.length));
  const lines = results.map((result) => `${result.status === 0 ? 'PASS' : 'FAIL'}  ${result.name.padEnd(width)}  ${result.seconds}s`);
  const failed = results.filter((result) => result.status !== 0).map((result) => result.name);
  lines.push(failed.length === 0 ? `check:all: ${results.length} gate(s) passed` : `check:all: FAILED ${failed.join(', ')}`);
  return lines.join('\n');
};

const runGate = (gate) => {
  const started = Date.now();
  process.stdout.write(`\n=== check:all ${gate.name}: ${gate.command} ${gate.args.join(' ')}\n`);
  const plan = createSpawnPlan(gate.command, gate.args);
  const result = spawnSync(plan.file, plan.args, { stdio: 'inherit', env: process.env, ...plan.options });
  const status = typeof result.status === 'number' ? result.status : 1;
  return { name: gate.name, status, seconds: Math.round((Date.now() - started) / 1000) };
};

const main = (argv) => {
  const args = argv.filter((arg) => arg !== '--');
  if (args.includes('--list')) {
    for (const gate of CHECK_ALL_GATES) console.log(`${gate.name}: ${gate.command} ${gate.args.join(' ')}`);
    return 0;
  }
  const onlyIndex = args.indexOf('--only');
  const gates = selectGates(CHECK_ALL_GATES, onlyIndex >= 0 ? args[onlyIndex + 1] : undefined);
  const results = gates.map(runGate);
  console.log(`\n${formatSummary(results)}`);
  return results.every((result) => result.status === 0) ? 0 : 1;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
