import fs from 'node:fs';
import path from 'node:path';
import { resolvePlaybookConfig } from '../config/load.js';
import { validateVerifyRulesConfig } from '../config/validateVerifyRules.js';
import { isObject, isRepoRelative } from '../verify/emulationPaths.js';
import {
  agentEntryFile,
  buildAgentEntryModel,
  DEFAULT_AGENT_ENTRY_COMMAND,
  DEFAULT_EMULATION_MANIFEST,
  playthroughRunCommand,
  renderAgentEntryBlock,
  spliceAgentEntry,
  toPosixPath
} from './agentEntry.js';
import { findVerifyWorkflow, type VerifyWorkflowHit } from './workflowVerify.js';

/**
 * `playbook join` planner: one step that makes a repo agent-ready. It plans (and with write applies) four files:
 * playbook.config.json defaults with the requireAgentEntry rule on, the generated AGENTS.md block, an emulation
 * manifest stub and a CI workflow that runs the playthrough (when present) and verify. It never overwrites
 * content it does not own: AGENTS.md is edited only between the markers, an existing workflow or manifest is
 * left alone, and an existing config is only extended when it is in canonical JSON form. The workflow is not
 * generated (action `skipped`) when another workflow under .github/workflows already runs Playbook verify, so a
 * second job for the same purpose never lands next to the repo's own required check (see workflowVerify.ts).
 */

export type JoinTemplates = {
  /** templates/agent-entry/playbook.config.json */
  config: string;
  /** templates/agent-entry/AGENTS.md (carries an empty marker pair) */
  agents: string;
  /** templates/agent-entry/.github/workflows/playbook-verify.yml with {{PLAYBOOK}} {{INSTALL}} {{PLAYTHROUGH}} {{PLAYTHROUGH_RUN}} */
  workflow: string;
  /** templates/agent-entry/docs/emulation-harness.json */
  manifest: string;
};

export type JoinActionKind = 'create' | 'update' | 'unchanged' | 'exists' | 'skipped' | 'manual' | 'blocked';

export type JoinAction = {
  path: string;
  action: JoinActionKind;
  detail: string;
  /** True for the files `join --check` and the requireAgentEntry rule own (config entry and agent block). */
  gated: boolean;
  /** Full file content to write, present for create and update. */
  content?: string;
  /** For `skipped`: the existing workflow job that already runs Playbook verify. */
  covers?: VerifyWorkflowHit;
};

export type JoinPlan = {
  command: string;
  actions: JoinAction[];
  nextSteps: string[];
};

export const JOIN_CONFIG_FILE = 'playbook.config.json';
export const JOIN_WORKFLOW_FILE = '.github/workflows/playbook-verify.yml';

const readText = (absolute: string): string | null => (fs.existsSync(absolute) ? fs.readFileSync(absolute, 'utf8') : null);
const lf = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const stringifyConfig = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** How agents call the CLI here, from the lockfile: pnpm, yarn, else npx (a repo-local install, never a global). */
export const detectPlaybookCommand = (repoRoot: string): string => {
  if (fs.existsSync(path.join(repoRoot, 'pnpm-lock.yaml'))) return 'pnpm playbook';
  if (fs.existsSync(path.join(repoRoot, 'yarn.lock'))) return 'yarn playbook';
  return 'npx playbook';
};

const detectInstall = (repoRoot: string): string => {
  if (fs.existsSync(path.join(repoRoot, 'pnpm-lock.yaml'))) return 'corepack enable && pnpm install --frozen-lockfile';
  if (fs.existsSync(path.join(repoRoot, 'yarn.lock'))) return 'corepack enable && yarn install --immutable';
  if (fs.existsSync(path.join(repoRoot, 'package-lock.json'))) return 'npm ci';
  return 'npm install';
};

const withAgentEntryRule = (raw: Record<string, unknown>, command: string): Record<string, unknown> => {
  const verify = isObject(raw.verify) ? raw.verify : {};
  const rules = isObject(verify.rules) ? verify.rules : {};
  return { ...raw, verify: { ...verify, rules: { ...rules, requireAgentEntry: [{ file: 'AGENTS.md', command }] } } };
};

const configuredEntries = (raw: Record<string, unknown>): unknown[] | null => {
  const verify = isObject(raw.verify) ? raw.verify : null;
  const rules = verify && isObject(verify.rules) ? verify.rules : null;
  const entries = rules ? rules.requireAgentEntry : undefined;
  return Array.isArray(entries) && entries.length > 0 ? entries : null;
};

const readManifestScript = (manifestText: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(lf(manifestText));
    if (!isObject(parsed) || !isObject(parsed.playthrough) || typeof parsed.playthrough.script !== 'string') return null;
    return toPosixPath(parsed.playthrough.script.trim()) || null;
  } catch {
    return null;
  }
};

export const planJoin = (repoRoot: string, templates: JoinTemplates, options: { command?: string } = {}): JoinPlan => {
  const actions: JoinAction[] = [];
  const configPath = path.join(repoRoot, JOIN_CONFIG_FILE);
  const configText = readText(configPath);
  let command = options.command?.trim() || detectPlaybookCommand(repoRoot);
  let plannedRaw: Record<string, unknown> | null = null;

  if (configText === null) {
    const template: unknown = JSON.parse(lf(templates.config));
    plannedRaw = withAgentEntryRule(isObject(template) ? template : {}, command);
    actions.push({ path: JOIN_CONFIG_FILE, action: 'create', detail: 'defaults with the requireAgentEntry rule on', gated: true, content: stringifyConfig(plannedRaw) });
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(lf(configText));
    } catch {
      parsed = undefined;
    }
    if (!isObject(parsed)) {
      actions.push({ path: JOIN_CONFIG_FILE, action: 'blocked', detail: 'not a JSON object; fix it, then rerun join', gated: true });
    } else {
      const entries = configuredEntries(parsed);
      if (entries) {
        const first = entries[0];
        const configured = isObject(first) && typeof first.command === 'string' ? first.command.trim() : '';
        // The committed entry decides the command the block renders, so join and verify always agree.
        command = configured || DEFAULT_AGENT_ENTRY_COMMAND;
        plannedRaw = parsed;
        actions.push({ path: JOIN_CONFIG_FILE, action: 'unchanged', detail: 'requireAgentEntry already configured', gated: true });
      } else {
        plannedRaw = withAgentEntryRule(parsed, command);
        const canonical = stringifyConfig(parsed) === lf(configText);
        if (canonical) {
          const next = stringifyConfig(plannedRaw);
          actions.push({
            path: JOIN_CONFIG_FILE,
            action: 'update',
            detail: 'adds verify.rules.requireAgentEntry; nothing else changes',
            gated: true,
            content: configText.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next
          });
        } else {
          actions.push({
            path: JOIN_CONFIG_FILE,
            action: 'manual',
            detail: `not in canonical 2-space JSON form, so join will not rewrite it; add "requireAgentEntry": [{ "file": "AGENTS.md", "command": "${command}" }] under verify.rules`,
            gated: true
          });
        }
      }
    }
  }

  const nextSteps: string[] = [];
  if (!plannedRaw) {
    return { command, actions, nextSteps: [`Fix ${JOIN_CONFIG_FILE} so it is a JSON object, then run: ${command} join`] };
  }

  const { config } = validateVerifyRulesConfig(resolvePlaybookConfig(plannedRaw).config);
  for (const entry of config.verify.rules.requireAgentEntry) {
    const file = agentEntryFile(entry);
    if (!isRepoRelative(file)) {
      actions.push({ path: file, action: 'blocked', detail: 'agent entry file must be a relative path inside the repo', gated: true });
      continue;
    }
    const existing = readText(path.join(repoRoot, file));
    const block = renderAgentEntryBlock(buildAgentEntryModel(repoRoot, config, entry));
    const result = spliceAgentEntry(existing, block, templates.agents);
    if (result.status === 'invalid') {
      actions.push({ path: file, action: 'blocked', detail: `marker lines are broken (${result.reason}); fix them by hand, then rerun join`, gated: true });
    } else if (result.status === 'unchanged') {
      actions.push({ path: file, action: 'unchanged', detail: 'Playbook block is current', gated: true });
    } else {
      const detail = { created: 'new file with the Playbook block', appended: 'appends the Playbook block; existing text is kept', updated: 'refreshes the Playbook block between the markers only' }[result.status];
      actions.push({ path: file, action: result.status === 'created' ? 'create' : 'update', detail, gated: true, content: result.content });
    }
  }

  const harness = config.verify.rules.requireEmulationHarness;
  let playthrough = readManifestScript(templates.manifest) ?? 'scripts/emulation/playthrough.mjs';
  if (harness.length > 0) {
    const manifestText = readText(path.join(repoRoot, harness[0].manifest));
    playthrough = (manifestText && readManifestScript(manifestText)) || playthrough;
    actions.push({ path: toPosixPath(harness[0].manifest), action: 'unchanged', detail: 'requireEmulationHarness already configured', gated: false });
  } else if (fs.existsSync(path.join(repoRoot, DEFAULT_EMULATION_MANIFEST))) {
    const manifestText = readText(path.join(repoRoot, DEFAULT_EMULATION_MANIFEST));
    playthrough = (manifestText && readManifestScript(manifestText)) || playthrough;
    actions.push({ path: DEFAULT_EMULATION_MANIFEST, action: 'exists', detail: 'left as is', gated: false });
  } else {
    actions.push({ path: DEFAULT_EMULATION_MANIFEST, action: 'create', detail: 'emulation harness manifest stub (not enforced until listed in requireEmulationHarness)', gated: false, content: templates.manifest });
  }

  const covering = fs.existsSync(path.join(repoRoot, JOIN_WORKFLOW_FILE)) ? null : findVerifyWorkflow(repoRoot, { exclude: [JOIN_WORKFLOW_FILE] });
  if (fs.existsSync(path.join(repoRoot, JOIN_WORKFLOW_FILE))) {
    actions.push({ path: JOIN_WORKFLOW_FILE, action: 'exists', detail: 'left as is; compare it with the join template if CI does not run verify', gated: false });
  } else if (covering) {
    actions.push({
      path: JOIN_WORKFLOW_FILE,
      action: 'skipped',
      detail: `${path.posix.basename(covering.file)} job "${covering.job}" already runs verify`,
      gated: false,
      covers: covering
    });
  } else {
    const workflow = templates.workflow
      .split('{{PLAYBOOK}}').join(command)
      .split('{{INSTALL}}').join(detectInstall(repoRoot))
      .split('{{PLAYTHROUGH_RUN}}').join(playthroughRunCommand(playthrough))
      .split('{{PLAYTHROUGH}}').join(playthrough);
    actions.push({ path: JOIN_WORKFLOW_FILE, action: 'create', detail: 'CI: playthrough (when its script exists), then verify', gated: false, content: workflow });
  }

  const pending = actions.filter((action) => action.action === 'create' || action.action === 'update');
  const blocked = actions.filter((action) => action.action === 'blocked' || action.action === 'manual');
  for (const action of blocked) nextSteps.push(`Resolve ${action.path}: ${action.detail}.`);
  if (pending.length > 0) nextSteps.push(`Apply the plan: ${command} join --write`);
  nextSteps.push(`Run the gate: ${command} verify --json`);
  if (pending.length > 0) nextSteps.push(`Commit: ${pending.map((action) => action.path).join(', ')}`);
  nextSteps.push(`Make "${command}" resolve in CI with a repo-local Playbook install (https://github.com/fawxzzy/playbook/blob/main/docs/CONSUMER_INTEGRATION_CONTRACT.md).`);
  if (harness.length === 0) {
    nextSteps.push(`When the app has a harness: complete ${DEFAULT_EMULATION_MANIFEST}, add { "manifest": "${DEFAULT_EMULATION_MANIFEST}", "requireReceipt": true } to verify.rules.requireEmulationHarness, then run: ${command} join --write`);
  }
  return { command, actions, nextSteps };
};

/** Writes every create/update action. Paths come from the plan, which only names repo-relative files. */
export const applyJoinPlan = (repoRoot: string, plan: JoinPlan): string[] => {
  const written: string[] = [];
  for (const action of plan.actions) {
    if ((action.action !== 'create' && action.action !== 'update') || action.content === undefined) continue;
    const absolute = path.join(repoRoot, action.path);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, action.content, 'utf8');
    written.push(action.path);
  }
  return written;
};

/** `join --check`: true when the config entry and every agent block are current (the files verify enforces). */
export const joinPlanIsCurrent = (plan: JoinPlan): boolean => plan.actions.filter((action) => action.gated).every((action) => action.action === 'unchanged');
