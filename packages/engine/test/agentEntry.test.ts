import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig, type PlaybookConfig } from '../src/config/schema.js';
import { resolvePlaybookConfig } from '../src/config/load.js';
import {
  AGENT_ENTRY_END,
  AGENT_ENTRY_PROBLEM_CODES,
  AGENT_ENTRY_START,
  AGENT_ENTRY_VERSION,
  buildAgentEntryModel,
  locateAgentEntry,
  renderAgentEntryBlock,
  requireAgentEntry,
  spliceAgentEntry
} from '../src/agentEntry/agentEntry.js';
import { getCoreRules } from '../src/rules/coreRules.js';

const TEMPLATE = `# AGENTS.md\n\nRepo text.\n\n${AGENT_ENTRY_START}\n${AGENT_ENTRY_END}\n`;

const makeRoot = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-agent-entry-'));

const withEntry = (base: PlaybookConfig, entry: { file?: string; command?: string } = {}): PlaybookConfig => ({
  ...base,
  verify: { ...base.verify, rules: { ...base.verify.rules, requireAgentEntry: [entry] } }
});

const render = (root: string, config: PlaybookConfig): string => renderAgentEntryBlock(buildAgentEntryModel(root, config, config.verify.rules.requireAgentEntry[0] ?? {}));
const codes = (failures: ReturnType<typeof requireAgentEntry>): string[] => failures.map((failure) => failure.message.split(':')[0]!);

describe('agent entry render', () => {
  it('is deterministic, LF only, versioned, and carries no CLI version or timestamp', () => {
    const root = makeRoot();
    const config = withEntry(defaultConfig);
    const first = render(root, config);
    expect(render(root, config)).toBe(first);
    expect(first).not.toContain('\r');
    expect(first.split('\n')[0]).toBe(AGENT_ENTRY_START);
    expect(first.split('\n')[1]).toContain(AGENT_ENTRY_VERSION);
    expect(first.endsWith(AGENT_ENTRY_END)).toBe(true);
    expect(first).not.toMatch(/\d{4}-\d{2}-\d{2}T|\b0\.\d+\.\d+\b/);
    expect(first.split('\n').every((line) => line === line.trimEnd())).toBe(true);
  });

  it('renders the configured command and one line per enforced rule, with forward-slash paths', () => {
    const root = makeRoot();
    const config = withEntry(
      {
        ...defaultConfig,
        verify: {
          ...defaultConfig.verify,
          rules: {
            ...defaultConfig.verify.rules,
            migrationsAppendOnly: [{ globs: ['db\\migrations\\**'] }],
            generatedFilesInSync: [{ inputs: ['schema.json'], outputs: ['src\\gen.ts'], regenerate: 'pnpm gen' }]
          }
        }
      },
      { command: 'pnpm playbook' }
    );
    const block = render(root, config);
    expect(block).toContain('`pnpm playbook verify --json`');
    expect(block).toContain('`db/migrations/**`');
    expect(block).toContain('`src/gen.ts` with `pnpm gen`');
    expect(block).not.toContain('\\');
  });

  it('names the playthrough script and receipt when an emulation harness is configured', () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'harness.json'), JSON.stringify({ playthrough: { script: 'scripts\\play.mjs' } }));
    const base = withEntry(defaultConfig);
    const config = { ...base, verify: { ...base.verify, rules: { ...base.verify.rules, requireEmulationHarness: [{ manifest: 'docs/harness.json', requireReceipt: true }] } } };
    const block = render(root, config);
    expect(block).toContain('`node scripts/play.mjs`');
    expect(block).toContain('`.playbook/emulation-receipt.json`');
    expect(block).not.toContain('Emulation receipt: not enforced yet');
  });
});

describe('spliceAgentEntry', () => {
  const block = `${AGENT_ENTRY_START}\nbody\n${AGENT_ENTRY_END}`;

  it('creates from the template when the file is missing', () => {
    const result = spliceAgentEntry(null, block, TEMPLATE);
    expect(result).toEqual({ status: 'created', content: `# AGENTS.md\n\nRepo text.\n\n${block}\n` });
  });

  it('appends to a file without markers and keeps every existing byte', () => {
    const existing = '# Mine\n\nKeep this.';
    const result = spliceAgentEntry(existing, block, TEMPLATE);
    expect(result.status).toBe('appended');
    expect(result.status !== 'invalid' && result.content.startsWith(existing)).toBe(true);
  });

  it('updates only between the markers and is unchanged on rerun', () => {
    const existing = `top\n${AGENT_ENTRY_START}\nold\n${AGENT_ENTRY_END}\nbottom\n`;
    const result = spliceAgentEntry(existing, block, TEMPLATE);
    expect(result).toEqual({ status: 'updated', content: `top\n${block}\nbottom\n` });
    if (result.status === 'invalid') throw new Error('unexpected');
    expect(spliceAgentEntry(result.content, block, TEMPLATE)).toEqual({ status: 'unchanged', content: result.content });
  });

  it('keeps CRLF line endings and a byte-order mark', () => {
    const existing = `\uFEFFtop\r\n${AGENT_ENTRY_START}\r\nold\r\n${AGENT_ENTRY_END}\r\nbottom\r\n`;
    const result = spliceAgentEntry(existing, block, TEMPLATE);
    expect(result).toEqual({ status: 'updated', content: `\uFEFFtop\r\n${block.replace(/\n/g, '\r\n')}\r\nbottom\r\n` });
    if (result.status === 'invalid') throw new Error('unexpected');
    expect(spliceAgentEntry(result.content, block, TEMPLATE).status).toBe('unchanged');
  });

  it('refuses duplicate or out-of-order markers', () => {
    expect(spliceAgentEntry(`${AGENT_ENTRY_START}\n${AGENT_ENTRY_START}\n${AGENT_ENTRY_END}\n`, block, TEMPLATE).status).toBe('invalid');
    expect(spliceAgentEntry(`${AGENT_ENTRY_END}\n${AGENT_ENTRY_START}\n`, block, TEMPLATE).status).toBe('invalid');
    expect(spliceAgentEntry(`${AGENT_ENTRY_START}\nno end\n`, block, TEMPLATE).status).toBe('invalid');
  });

  it('ignores markers quoted inline, so docs can mention them', () => {
    expect(locateAgentEntry(`See \`${AGENT_ENTRY_START}\` in the guide.`)).toEqual({ kind: 'none' });
  });
});

describe('requireAgentEntry', () => {
  it('is a no-op with no configured entries (default config)', () => {
    const root = makeRoot();
    expect(defaultConfig.verify.rules.requireAgentEntry).toEqual([]);
    const rule = getCoreRules(defaultConfig).find((candidate) => candidate.id === 'requireAgentEntry')!;
    expect(rule.check({ repoRoot: root, changedFiles: [] } as never)).toEqual({ failures: [] });
  });

  it('passes on a fresh render and fails stale after a config change', () => {
    const root = makeRoot();
    const config = withEntry(defaultConfig);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), `# x\n\n${render(root, config)}\n`);
    expect(requireAgentEntry(root, config, config.verify.rules.requireAgentEntry)).toEqual([]);

    const changed = withEntry(
      { ...defaultConfig, verify: { ...defaultConfig.verify, rules: { ...defaultConfig.verify.rules, migrationsAppendOnly: [{ globs: ['db/**'] }] } } }
    );
    const failures = requireAgentEntry(root, changed, changed.verify.rules.requireAgentEntry);
    expect(codes(failures)).toEqual(['agent-entry-stale']);
    expect(failures[0]).toMatchObject({ id: 'requireAgentEntry', evidence: 'AGENTS.md#PLAYBOOK:AGENT_ENTRY', fix: 'Run: npx playbook join --write' });
  });

  it('accepts a CRLF checkout of a current block (Windows) and trailing spaces', () => {
    const root = makeRoot();
    const config = withEntry(defaultConfig);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), `\uFEFF${render(root, config).replace(/\n/g, '  \r\n')}\r\n`);
    expect(requireAgentEntry(root, config, config.verify.rules.requireAgentEntry)).toEqual([]);
  });

  it('reports missing file, missing markers, broken markers and paths outside the repo', () => {
    const root = makeRoot();
    const config = withEntry(defaultConfig);
    const entries = config.verify.rules.requireAgentEntry;
    expect(codes(requireAgentEntry(root, config, entries))).toEqual(['agent-entry-file-missing']);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# no block\n');
    expect(codes(requireAgentEntry(root, config, entries))).toEqual(['agent-entry-markers-missing']);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), `${AGENT_ENTRY_END}\n${AGENT_ENTRY_START}\n`);
    expect(codes(requireAgentEntry(root, config, entries))).toEqual(['agent-entry-markers-invalid']);
    expect(codes(requireAgentEntry(root, config, [{ file: '..\\outside.md' }]))).toEqual(['agent-entry-path-invalid']);
    expect(codes(requireAgentEntry(root, config, [{ file: '../outside.md' }]))).toEqual(['agent-entry-path-invalid']);
    expect(codes(requireAgentEntry(root, config, [{ file: path.join(os.tmpdir(), 'x.md') }]))).toEqual(['agent-entry-path-invalid']);
  });

  it('treats a backslash file path like its forward-slash form', () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, 'docs'));
    const config = withEntry(defaultConfig, { file: 'docs\\AGENTS.md' });
    fs.writeFileSync(path.join(root, 'docs', 'AGENTS.md'), render(root, config));
    expect(requireAgentEntry(root, config, config.verify.rules.requireAgentEntry)).toEqual([]);
    expect(render(root, config)).toContain('`docs/AGENTS.md`');
  });

  it('only emits documented problem codes', () => {
    const root = makeRoot();
    const config = withEntry(defaultConfig);
    for (const code of codes(requireAgentEntry(root, config, config.verify.rules.requireAgentEntry))) {
      expect(AGENT_ENTRY_PROBLEM_CODES).toContain(code);
    }
  });

  it('resolvePlaybookConfig fills defaults like loadConfig', () => {
    const { config } = resolvePlaybookConfig({ verify: { rules: { requireAgentEntry: [{ file: 'AGENTS.md' }] } } });
    expect(config.verify.rules.requireAgentEntry).toEqual([{ file: 'AGENTS.md' }]);
    expect(config.verify.rules.requireEmulationHarness).toEqual([]);
  });
});
