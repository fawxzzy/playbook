import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyJoinPlan, joinPlanIsCurrent, planJoin, type JoinTemplates } from '@zachariahredfield/playbook-engine';
import { ExitCode } from '../lib/cliContract.js';

/**
 * `playbook join`: one step that makes a repo agent-ready (docs/AGENT_ENTRY.md). Dry-run by default: it prints
 * the plan and writes nothing. `--write` applies it; `--check` exits 1 when the config entry or the AGENTS.md
 * block is not current. Output keeps the plan's step order (no sorted nextActions), so the printed next steps
 * read top to bottom.
 */

export type JoinOptions = {
  format: 'text' | 'json';
  quiet: boolean;
  write: boolean;
  check: boolean;
  command?: string;
};

export const JOIN_RESULT_SCHEMA = 'playbook-join.v1';

const resolveJoinTemplateRoot = (): string => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../templates/agent-entry'),
    path.resolve(currentDir, '../../templates/agent-entry'),
    path.resolve(currentDir, '../../../templates/agent-entry'),
    path.resolve(currentDir, '../../../../templates/agent-entry')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'AGENTS.md'))) return candidate;
  }
  throw new Error(`Playbook join templates are missing. Checked: ${candidates.join(', ')}`);
};

/** Templates are read as LF without a BOM, so a CRLF checkout of Playbook writes the same bytes as Linux. */
const readTemplate = (root: string, relativePath: string): string =>
  fs.readFileSync(path.join(root, ...relativePath.split('/')), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export const loadJoinTemplates = (root = resolveJoinTemplateRoot()): JoinTemplates => ({
  config: readTemplate(root, 'playbook.config.json'),
  agents: readTemplate(root, 'AGENTS.md'),
  workflow: readTemplate(root, '.github/workflows/playbook-verify.yml'),
  manifest: readTemplate(root, 'docs/emulation-harness.json')
});

export const runJoin = (cwd: string, options: JoinOptions): number => {
  const plan = planJoin(cwd, loadJoinTemplates(), { command: options.command });
  const blocked = plan.actions.some((action) => action.action === 'blocked');
  const current = joinPlanIsCurrent(plan);
  const mode = options.check ? 'check' : options.write ? 'write' : 'dry-run';
  const written = mode === 'write' && !blocked ? applyJoinPlan(cwd, plan) : [];
  const exitCode = blocked || (mode === 'check' && !current) ? ExitCode.Failure : ExitCode.Success;
  const nextSteps = mode === 'write' && written.length > 0 ? plan.nextSteps.filter((step) => !step.startsWith('Apply the plan:')) : plan.nextSteps;

  if (options.format === 'json') {
    const payload = {
      schemaVersion: JOIN_RESULT_SCHEMA,
      command: 'join',
      ok: exitCode === ExitCode.Success,
      exitCode,
      mode,
      current,
      playbookCommand: plan.command,
      actions: plan.actions.map(({ path: file, action, detail, gated, covers }) => ({ path: file, action, detail, gated, ...(covers ? { covers } : {}) })),
      written,
      nextSteps
    };
    console.log(JSON.stringify(payload, null, 2));
    return exitCode;
  }

  if (!options.quiet) {
    const heading =
      mode === 'check'
        ? current
          ? 'Playbook join: agent entry is current.'
          : 'Playbook join: agent entry is NOT current.'
        : mode === 'write'
          ? blocked
            ? 'Playbook join: blocked, nothing written.'
            : `Playbook join: wrote ${written.length} file(s).`
          : 'Playbook join (dry run, nothing written):';
    console.log(heading);
    console.log('');
    for (const action of plan.actions) console.log(`- ${action.action.padEnd(9)} ${action.path}: ${action.detail}`);
    console.log('');
    console.log('Next steps:');
    for (const [index, step] of nextSteps.entries()) console.log(`${index + 1}. ${step}`);
  }
  return exitCode;
};
