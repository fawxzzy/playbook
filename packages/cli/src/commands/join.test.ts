import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadJoinTemplates, runJoin } from './join.js';
import { runVerify } from './verify.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const START = '<!-- PLAYBOOK:AGENT_ENTRY_START -->';

const makeRepo = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-join-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
};

/** The JSON fields these tests read from `join --json` and `verify --json`. */
type CapturedPayload = {
  schemaVersion?: string;
  mode?: string;
  playbookCommand?: string;
  current?: boolean;
  ok?: boolean;
  written: string[];
  nextSteps: string[];
  actions: Array<{ path: string; action: string; gated: boolean }>;
  findings: Array<{ id: string }>;
};

/** Runs a command and returns its exit code plus the parsed JSON it printed. */
const capture = async (run: () => number | Promise<number>): Promise<{ exitCode: number; payload: CapturedPayload }> => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  });
  try {
    const exitCode = await run();
    return { exitCode, payload: JSON.parse(lines.join('\n')) };
  } finally {
    spy.mockRestore();
  }
};

const join = (cwd: string, extra: Partial<{ write: boolean; check: boolean; command: string }> = {}) =>
  capture(() => runJoin(cwd, { format: 'json', quiet: false, write: false, check: false, ...extra }));

const listFiles = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !path.join(entry.parentPath, entry.name).includes(`${path.sep}.git${path.sep}`))
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('playbook join', () => {
  it('empty repo -> join --write -> verify green in one step, and a rerun changes nothing', async () => {
    const repo = makeRepo();
    const written = await join(repo, { write: true });
    expect(written.exitCode).toBe(0);
    expect(written.payload.schemaVersion).toBe('playbook-join.v1');
    expect(written.payload.written).toEqual(['playbook.config.json', 'AGENTS.md', 'docs/emulation-harness.json', '.github/workflows/playbook-verify.yml']);
    expect(listFiles(repo)).toEqual(['.github/workflows/playbook-verify.yml', 'AGENTS.md', 'docs/emulation-harness.json', 'playbook.config.json']);

    const config = JSON.parse(fs.readFileSync(path.join(repo, 'playbook.config.json'), 'utf8'));
    expect(config.verify.rules.requireAgentEntry).toEqual([{ file: 'AGENTS.md', command: 'npx playbook' }]);
    const workflow = fs.readFileSync(path.join(repo, '.github/workflows/playbook-verify.yml'), 'utf8');
    expect(workflow).not.toContain('{{');
    expect(workflow).toContain('run: npx playbook verify --ci --json');

    const verify = await capture(() => runVerify(repo, { format: 'json', ci: false, quiet: false, explain: false, policy: false }));
    expect(verify.payload.ok).toBe(true);
    expect(verify.exitCode).toBe(0);

    const before = listFiles(repo).map((file) => fs.readFileSync(path.join(repo, file), 'utf8'));
    const rerun = await join(repo, { write: true });
    expect(rerun.payload.written).toEqual([]);
    expect(rerun.payload.current).toBe(true);
    expect(listFiles(repo).map((file) => fs.readFileSync(path.join(repo, file), 'utf8'))).toEqual(before);
    expect((await join(repo, { check: true })).exitCode).toBe(0);
  });

  it('dry run is the default and writes nothing', async () => {
    const repo = makeRepo();
    const result = await join(repo);
    expect(result.exitCode).toBe(0);
    expect(result.payload.mode).toBe('dry-run');
    expect(result.payload.actions.map((action: { action: string }) => action.action)).toEqual(['create', 'create', 'create', 'create']);
    expect(result.payload.nextSteps[0]).toBe('Apply the plan: npx playbook join --write');
    expect(listFiles(repo)).toEqual([]);
  });

  it('keeps an existing AGENTS.md, workflow and manifest, and only adds the block', async () => {
    const repo = makeRepo();
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Ours\r\n\r\nKeep every word.\r\n');
    fs.mkdirSync(path.join(repo, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.github', 'workflows', 'playbook-verify.yml'), 'name: ours\n');
    fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), '');
    const result = await join(repo, { write: true });
    expect(result.payload.playbookCommand).toBe('pnpm playbook');
    const agents = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
    expect(agents.startsWith('# Ours\r\n\r\nKeep every word.\r\n')).toBe(true);
    expect(agents).toContain(START);
    expect(agents).toContain('`pnpm playbook verify --json`');
    expect(agents.replace(/\r\n/g, '')).not.toContain('\n');
    expect(fs.readFileSync(path.join(repo, '.github', 'workflows', 'playbook-verify.yml'), 'utf8')).toBe('name: ours\n');
    expect((await join(repo, { check: true })).exitCode).toBe(0);
  });

  it('--check fails when the block is stale and --write repairs only between the markers', async () => {
    const repo = makeRepo();
    await join(repo, { write: true });
    const file = path.join(repo, 'AGENTS.md');
    fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\nAfter the block.\n`);
    const configPath = path.join(repo, 'playbook.config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.verify.rules.migrationsAppendOnly = [{ globs: ['db/migrations/**'] }];
    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

    const check = await join(repo, { check: true });
    expect(check.exitCode).toBe(1);
    expect(check.payload.current).toBe(false);
    const verify = await capture(() => runVerify(repo, { format: 'json', ci: false, quiet: false, explain: false, policy: false }));
    expect(verify.exitCode).not.toBe(0);
    expect(verify.payload.findings.map((finding: { id: string }) => finding.id)).toContain('verify.failure.requireAgentEntry');

    await join(repo, { write: true });
    const agents = fs.readFileSync(file, 'utf8');
    expect(agents).toContain('`db/migrations/**`');
    expect(agents.endsWith('\nAfter the block.\n')).toBe(true);
    expect((await join(repo, { check: true })).exitCode).toBe(0);
  });

  it('never rewrites a non-canonical config; it asks for the one-line edit instead', async () => {
    const repo = makeRepo();
    const original = '{"version":1}\n';
    fs.writeFileSync(path.join(repo, 'playbook.config.json'), original);
    const result = await join(repo, { write: true });
    expect(result.payload.actions[0]).toMatchObject({ path: 'playbook.config.json', action: 'manual', gated: true });
    expect(fs.readFileSync(path.join(repo, 'playbook.config.json'), 'utf8')).toBe(original);
    expect((await join(repo, { check: true })).exitCode).toBe(1);
  });

  it('blocks on broken markers and writes nothing', async () => {
    const repo = makeRepo();
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), `${START}\n${START}\n`);
    const result = await join(repo, { write: true });
    expect(result.exitCode).toBe(1);
    expect(result.payload.written).toEqual([]);
    expect(listFiles(repo)).toEqual(['AGENTS.md']);
  });

  it('ships an emulation manifest stub identical to the documented template', () => {
    const templates = loadJoinTemplates(path.join(repoRoot, 'templates', 'agent-entry'));
    const documented = fs.readFileSync(path.join(repoRoot, 'docs', 'templates', 'emulation-harness.example.json'), 'utf8').replace(/\r\n/g, '\n');
    expect(templates.manifest).toBe(documented);
    expect(templates.agents).not.toContain('\r');
    expect(JSON.parse(templates.config).verify.rules.requireAgentEntry).toBeUndefined();
  });
});
