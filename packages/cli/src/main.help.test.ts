import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { listRegisteredCommands } from './commands/index.js';
import { COMMANDS_WITH_OWN_HELP, renderMetadataHelp } from './lib/commandHelp.js';

/**
 * Pattern under test: a help request is answered by the dispatcher and never runs a command, writes a file,
 * or fails. Before this, `analyze|plan|index|fix|context|... --help` ran live and every command's help run wrote
 * `.playbook/runtime/current/*` telemetry. The table iterates the registry, so a command registered without
 * help fails here instead of in a user's repository.
 */
const cliEntrypoint = path.resolve(process.cwd(), 'dist', 'main.js');
const commandNames = listRegisteredCommands().map((command) => command.name);
const tempRoots: string[] = [];

const createFixtureRepo = (): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-help-guard-'));
  tempRoots.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'help-guard-fixture', version: '0.0.0' }, null, 2), 'utf8');
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, 'docs', 'README.md'), '# fixture\n', 'utf8');
  return root;
};

const snapshot = (root: string): string[] => {
  const entries: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        entries.push(`${relative}/`);
        walk(full);
      } else {
        entries.push(`${relative}:${fs.statSync(full).size}`);
      }
    }
  };
  walk(root);
  return entries.sort();
};

const runCli = (cwd: string, args: string[]) =>
  spawnSync(process.execPath, [cliEntrypoint, ...args], { cwd, encoding: 'utf8', timeout: 60000 });

const expectHelpWithoutSideEffects = (args: string[]): void => {
  const repo = createFixtureRepo();
  const before = snapshot(repo);

  const result = runCli(repo, args);

  expect(result.status, `exit code of playbook ${args.join(' ')}\n${result.stderr}`).toBe(0);
  expect(result.stdout.trim().length, `help text of playbook ${args.join(' ')}`).toBeGreaterThan(0);
  expect(result.stdout).toMatch(/playbook/i);
  expect(result.stderr.trim()).toBe('');
  expect(snapshot(repo), `files changed by playbook ${args.join(' ')}`).toEqual(before);
};

describe('help never runs a command', () => {
  afterAll(() => {
    while (tempRoots.length > 0) {
      const root = tempRoots.pop();
      if (root) fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('covers every registered command', () => {
    expect(commandNames.length).toBeGreaterThanOrEqual(61);
  });

  it('has metadata help for every registered command and only opts in registered commands to their own help', () => {
    for (const name of commandNames) {
      expect(renderMetadataHelp(name), name).toContain(`playbook ${name}`);
    }
    for (const name of COMMANDS_WITH_OWN_HELP) {
      expect(commandNames, `COMMANDS_WITH_OWN_HELP entry ${name} is not a registered command`).toContain(name);
    }
  });

  it.each(commandNames.flatMap((name) => [[name, '--help'], [name, '-h']]))(
    'playbook %s %s prints help, exits 0 and writes nothing',
    (name, flag) => {
      expectHelpWithoutSideEffects([name, flag]);
    }
  );

  it.each(commandNames)('playbook help %s prints help, exits 0 and writes nothing', (name) => {
    expectHelpWithoutSideEffects(['help', name]);
  });

  // The subcommand is never reached: `memory promote --help` is help, not a promotion.
  it.each([
    ['memory', 'promote'],
    ['patterns', 'promote'],
    ['improve', 'apply-safe'],
    ['improve', 'approve'],
    ['release', 'sync'],
    ['learn', 'draft'],
    ['query', 'modules'],
    ['story', 'create'],
    ['session', 'cleanup'],
    ['ignore', 'apply'],
    ['docs', 'consolidate'],
    ['promote', 'story']
  ])('playbook %s %s --help is help and not the subcommand', (name, subcommand) => {
    expectHelpWithoutSideEffects([name, subcommand, '--help']);
  });

  it('answers help for a command given after global options or with the help flag before the command', () => {
    expectHelpWithoutSideEffects(['--json', 'plan', '--help']);
    expectHelpWithoutSideEffects(['--format', 'json', 'index', '--help']);
    expectHelpWithoutSideEffects(['--help', 'fix']);
    expectHelpWithoutSideEffects(['--repo', '.', 'analyze', '--help']);
    expectHelpWithoutSideEffects(['--out', 'x.json', 'context', '--help']);
  });

  it('answers help for the whole CLI with no command, and fails for an unknown command', () => {
    expectHelpWithoutSideEffects(['--help']);
    expectHelpWithoutSideEffects(['-h']);
    expectHelpWithoutSideEffects(['help']);

    const repo = createFixtureRepo();
    const unknown = runCli(repo, ['help', 'no-such-command']);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('unknown command "no-such-command"');

    const unknownWithHelp = runCli(repo, ['no-such-command', '--help']);
    expect(unknownWithHelp.status).toBe(1);
    expect(unknownWithHelp.stderr).toContain('unknown command "no-such-command"');
  });
});
