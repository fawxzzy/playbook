import fs from 'node:fs';
import type { PlaybookConfig } from '../config/schema.js';
import type { ReportFailure } from '../report/types.js';
import { isObject, isRepoRelative, resolveInsideRepo } from '../verify/emulationPaths.js';

/**
 * Agent entry: one generated block of plain Markdown, between two marker lines in the repo's agent
 * instructions file (AGENTS.md by default), that tells any agent (Claude Code, Codex-style tools, Cursor and
 * others that read AGENTS.md) what Playbook is for in this repo, which commands to run, where config lives and
 * what never to do. The block is rendered only from playbook.config.json (plus the emulation manifests it
 * names), so it cannot drift: the opt-in verify rule `requireAgentEntry` fails when the committed block differs
 * from a fresh render. Everything outside the markers belongs to the repo and is never touched.
 */

export const AGENT_ENTRY_VERSION = 'agent-entry.v1';
export const AGENT_ENTRY_START = '<!-- PLAYBOOK:AGENT_ENTRY_START -->';
export const AGENT_ENTRY_END = '<!-- PLAYBOOK:AGENT_ENTRY_END -->';
export const DEFAULT_AGENT_ENTRY_FILE = 'AGENTS.md';
export const DEFAULT_AGENT_ENTRY_COMMAND = 'npx playbook';
/** Path `playbook join` writes the emulation manifest stub to when the repo has none configured. */
export const DEFAULT_EMULATION_MANIFEST = 'docs/emulation-harness.json';
export const DEFAULT_EMULATION_RECEIPT = '.playbook/emulation-receipt.json';
const DOCS_BASE = 'https://github.com/fawxzzy/playbook/blob/main/docs';

export type AgentEntryRuleEntry = PlaybookConfig['verify']['rules']['requireAgentEntry'][number];

export const AGENT_ENTRY_PROBLEM_CODES = [
  'agent-entry-path-invalid',
  'agent-entry-file-missing',
  'agent-entry-markers-missing',
  'agent-entry-markers-invalid',
  'agent-entry-stale'
] as const;

/** Repo paths are rendered with forward slashes on every platform, so a block written on Windows matches Linux. */
export const toPosixPath = (value: string): string => value.replace(/\\/g, '/');

export const agentEntryFile = (entry: AgentEntryRuleEntry): string => toPosixPath(entry.file?.trim() || DEFAULT_AGENT_ENTRY_FILE);
export const agentEntryCommand = (entry: AgentEntryRuleEntry): string => entry.command?.trim() || DEFAULT_AGENT_ENTRY_COMMAND;

type EmulationLine = { manifest: string; script: string | null; receipt: string | null };

export type AgentEntryModel = {
  command: string;
  files: string[];
  rules: string[];
  emulation: EmulationLine[];
  index: boolean;
};

const code = (value: string): string => `\`${value}\``;
const codeList = (values: string[]): string => values.map((value) => code(toPosixPath(value))).join(', ');

/** Reads `playthrough.script` from a configured emulation manifest; null when the manifest is missing or malformed. */
const readPlaythroughScript = (repoRoot: string, manifest: string): string | null => {
  const resolved = resolveInsideRepo(repoRoot, manifest);
  if (!resolved.ok) return null;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(resolved.absolute, 'utf8').replace(/^\uFEFF/, ''));
    if (!isObject(parsed) || !isObject(parsed.playthrough)) return null;
    const script = parsed.playthrough.script;
    return typeof script === 'string' && script.trim() ? toPosixPath(script.trim()) : null;
  } catch {
    return null;
  }
};

/** The shell command that runs a playthrough script: `node <script>` for JavaScript, the path otherwise. */
export const playthroughRunCommand = (script: string): string => (/\.(mjs|cjs|js)$/i.test(script) ? `node ${script}` : script);

/** Builds the render model from the effective (defaults-merged) config. Deterministic: config order is kept. */
export const buildAgentEntryModel = (repoRoot: string, config: PlaybookConfig, entry: AgentEntryRuleEntry): AgentEntryModel => {
  const rules = config.verify.rules;
  const lines: string[] = [];
  for (const rule of rules.requireNotesOnChanges ?? []) {
    lines.push(`Notes: a change to ${codeList(rule.whenChanged)} must also touch ${codeList(rule.mustTouch)}.`);
  }
  for (const rule of rules.migrationsAppendOnly ?? []) {
    lines.push(`Append-only: files matching ${codeList(rule.globs)} may be added, never edited, renamed or deleted.`);
  }
  for (const rule of rules.generatedFilesInSync ?? []) {
    const how = rule.regenerate ? ` with ${code(rule.regenerate)}` : '';
    lines.push(`Generated files: when ${codeList(rule.inputs)} change, regenerate ${codeList(rule.outputs)}${how} in the same change.`);
  }
  for (const rule of rules.requireTestRegistration ?? []) {
    lines.push(`Test registration: a new test matching ${codeList(rule.tests)} must be listed in ${codeList(rule.registries)}.`);
  }
  const emulation: EmulationLine[] = (rules.requireEmulationHarness ?? []).map((rule) => ({
    manifest: toPosixPath(rule.manifest),
    script: readPlaythroughScript(repoRoot, rule.manifest),
    receipt: rule.requireReceipt ? toPosixPath(rule.receipt ?? DEFAULT_EMULATION_RECEIPT) : null
  }));
  for (const line of emulation) {
    const receipt = line.receipt ? ` and its receipt ${code(line.receipt)} must be fresh and green` : '';
    lines.push(`Emulation harness: ${code(line.manifest)} must stay complete${receipt}.`);
  }
  const files = [...new Set((rules.requireAgentEntry ?? []).map(agentEntryFile))];
  if (!files.includes(agentEntryFile(entry))) files.push(agentEntryFile(entry));
  lines.push(`Agent entry: this block in ${codeList(files)} must match playbook.config.json.`);
  return { command: agentEntryCommand(entry), files, rules: lines, emulation, index: config.index !== undefined };
};

/** Renders the block, markers included, with LF line endings and no trailing whitespace. */
export const renderAgentEntryBlock = (model: AgentEntryModel): string => {
  const c = model.command;
  const out: string[] = [
    AGENT_ENTRY_START,
    `<!-- ${AGENT_ENTRY_VERSION}: generated by ${code(`${c} join --write`)} from playbook.config.json. Do not edit between the PLAYBOOK:AGENT_ENTRY markers; change the config and rerun the command. -->`,
    '',
    '## Playbook',
    '',
    'Playbook is the merge gate for this repository: deterministic checks that any agent or person runs before a change is merged. A red `verify` blocks the change. Fix the cause; never skip or silence a rule.',
    '',
    '### Run',
    ''
  ];
  let step = 1;
  out.push(`${step++}. ${code(`${c} verify --json`)}: before every push and before opening or updating a PR. Exit 0 is a pass; each failure names its rule, evidence and fix.`);
  if (model.emulation.length === 0) {
    out.push(
      `${step++}. Emulation receipt: not enforced yet. When the app has a harness, complete an emulation manifest (${code(`${c} join`)} writes a stub at ${code(DEFAULT_EMULATION_MANIFEST)}), list it under ${code('verify.rules.requireEmulationHarness')} with ${code('"requireReceipt": true')}, then rerun ${code(`${c} join --write`)}.`
    );
  }
  for (const line of model.emulation) {
    const run = line.script ? code(playthroughRunCommand(line.script)) : `the playthrough named in ${code(line.manifest)}`;
    const receipt = line.receipt
      ? `writes ${code(line.receipt)}, which verify requires to be fresh and green, so run it after a UI change and before verify`
      : 'run it after a UI change (verify checks the manifest, not a receipt)';
    out.push(`${step++}. ${run}: emulation playthrough for ${code(line.manifest)}; ${receipt}.`);
  }
  if (model.index) {
    out.push(`${step++}. ${code(`${c} index --json`)}, then ${code(`${c} query modules --json`)}: refresh and read the module map (opted in with ${code('index')} in playbook.config.json).`);
  }
  out.push(`${step++}. ${code(`${c} join --check`)}: confirms this block matches playbook.config.json; ${code(`${c} join --write`)} refreshes it.`);
  out.push('', '### Rules verify enforces here', '');
  for (const line of model.rules) out.push(`- ${line}`);
  out.push(
    '',
    '### Where things live',
    '',
    `- Config: ${code('playbook.config.json')} (rules under ${code('verify.rules')}; reference: ${DOCS_BASE}/REFERENCE/verify-rules.md).`,
    `- Generated state: ${code('.playbook/')} (index, reports, receipts). Regenerate it with the commands above; never hand-edit it.`,
    `- This block: ${codeList(model.files)}, between the PLAYBOOK:AGENT_ENTRY markers. Guide: ${DOCS_BASE}/AGENT_ENTRY.md.`,
    '',
    '### Never',
    '',
    '- Never edit between the PLAYBOOK:AGENT_ENTRY markers by hand.',
    '- Never bypass a failing verify: no skip flags, and no switching a rule off in the change that trips it.'
  );
  if (model.emulation.length > 0) {
    out.push('- Never let emulation test mode grant real effects, and never let the mock server write live data.');
  }
  out.push('- Never report a green verify as proof the app works on a real device: it is source and emulation evidence only.', AGENT_ENTRY_END);
  return out.join('\n');
};

export type AgentEntryRegion =
  | { kind: 'none' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'found'; startLine: number; endLine: number; block: string };

const isMarkerLine = (line: string, marker: string): boolean => line.trim() === marker;

/** Finds the block in LF text. Markers count only as whole lines, so a doc that quotes them inline is safe. */
export const locateAgentEntry = (text: string): AgentEntryRegion => {
  const lines = text.split('\n');
  const starts = lines.flatMap((line, index) => (isMarkerLine(line, AGENT_ENTRY_START) ? [index] : []));
  const ends = lines.flatMap((line, index) => (isMarkerLine(line, AGENT_ENTRY_END) ? [index] : []));
  if (starts.length === 0 && ends.length === 0) return { kind: 'none' };
  if (starts.length !== 1 || ends.length !== 1) {
    return { kind: 'invalid', reason: `expected one start and one end marker line, found ${starts.length} start and ${ends.length} end` };
  }
  if (ends[0] < starts[0]) return { kind: 'invalid', reason: 'the end marker comes before the start marker' };
  return { kind: 'found', startLine: starts[0], endLine: ends[0], block: lines.slice(starts[0], ends[0] + 1).join('\n') };
};

const normalizeBlock = (block: string): string =>
  block
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n');

export type SpliceResult =
  | { status: 'created' | 'appended' | 'updated' | 'unchanged'; content: string }
  | { status: 'invalid'; reason: string };

type TextShape = { body: string; bom: boolean; eol: '\n' | '\r\n' };

const readShape = (text: string): TextShape => {
  const bom = text.startsWith('\uFEFF');
  const withoutBom = bom ? text.slice(1) : text;
  return { body: withoutBom.replace(/\r\n/g, '\n'), bom, eol: withoutBom.includes('\r\n') ? '\r\n' : '\n' };
};

const writeShape = (body: string, shape: TextShape): string => `${shape.bom ? '\uFEFF' : ''}${shape.eol === '\r\n' ? body.replace(/\n/g, '\r\n') : body}`;

/**
 * Puts `block` into `existing` and touches nothing outside the markers. A file without markers gets the block
 * appended; a missing file (null) starts from `template`, which carries an empty marker pair. Line endings and a
 * byte-order mark are kept as the file had them. Duplicate or out-of-order markers are refused, never guessed.
 */
export const spliceAgentEntry = (existing: string | null, block: string, template: string): SpliceResult => {
  const created = existing === null;
  const shape = readShape(existing ?? template);
  const region = locateAgentEntry(shape.body);
  if (region.kind === 'invalid') return { status: 'invalid', reason: region.reason };
  if (region.kind === 'none') {
    const base = shape.body === '' ? '' : `${shape.body.endsWith('\n') ? shape.body : `${shape.body}\n`}\n`;
    return { status: created ? 'created' : 'appended', content: writeShape(`${base}${block}\n`, shape) };
  }
  if (!created && normalizeBlock(region.block) === normalizeBlock(block)) return { status: 'unchanged', content: existing };
  const lines = shape.body.split('\n');
  const next = [...lines.slice(0, region.startLine), block, ...lines.slice(region.endLine + 1)].join('\n');
  return { status: created ? 'created' : 'updated', content: writeShape(next, shape) };
};

const failure = (problem: (typeof AGENT_ENTRY_PROBLEM_CODES)[number], message: string, evidence: string, fix: string): ReportFailure => ({
  id: 'requireAgentEntry',
  message: `${problem}: ${message}`,
  evidence,
  fix
});

/** First 1-based line where two blocks differ, for a stale-block failure message. */
const firstDifference = (left: string, right: string): number => {
  const a = left.split('\n');
  const b = right.split('\n');
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if ((a[index] ?? '').trimEnd() !== (b[index] ?? '').trimEnd()) return index + 1;
  }
  return length;
};

/**
 * Opt-in rule body: each configured entry's file must hold exactly one block equal to a fresh render of the
 * current config. With no entries the rule is a no-op (no file read), so repos that did not opt in see nothing.
 */
export const requireAgentEntry = (repoRoot: string, config: PlaybookConfig, entries: AgentEntryRuleEntry[]): ReportFailure[] => {
  const failures: ReportFailure[] = [];
  for (const entry of entries) {
    const file = agentEntryFile(entry);
    const fix = `Run: ${agentEntryCommand(entry)} join --write`;
    const evidence = `${file}#PLAYBOOK:AGENT_ENTRY`;
    if (!isRepoRelative(file)) {
      failures.push(failure('agent-entry-path-invalid', `The agent entry file "${file}" must be a relative path inside the repo.`, file, 'Use a repo-relative path such as AGENTS.md.'));
      continue;
    }
    const resolved = resolveInsideRepo(repoRoot, file);
    if (!resolved.ok) {
      failures.push(
        resolved.code === 'path-outside-repo'
          ? failure('agent-entry-path-invalid', `The agent entry file "${file}" resolves outside the repo.`, file, 'Use a repo-relative path such as AGENTS.md.')
          : failure('agent-entry-file-missing', `${file} does not exist, so agents get no Playbook instructions.`, file, fix)
      );
      continue;
    }
    const { body } = readShape(fs.readFileSync(resolved.absolute, 'utf8'));
    const region = locateAgentEntry(body);
    if (region.kind === 'none') {
      failures.push(failure('agent-entry-markers-missing', `${file} has no Playbook agent entry block.`, evidence, fix));
      continue;
    }
    if (region.kind === 'invalid') {
      failures.push(
        failure('agent-entry-markers-invalid', `${file}: ${region.reason}.`, evidence, `Keep exactly one ${AGENT_ENTRY_START} line and one ${AGENT_ENTRY_END} line after it, then run ${agentEntryCommand(entry)} join --write.`)
      );
      continue;
    }
    const expected = renderAgentEntryBlock(buildAgentEntryModel(repoRoot, config, entry));
    if (normalizeBlock(region.block) !== normalizeBlock(expected)) {
      failures.push(
        failure(
          'agent-entry-stale',
          `The Playbook block in ${file} does not match playbook.config.json (first difference at block line ${firstDifference(region.block, expected)}).`,
          evidence,
          fix
        )
      );
    }
  }
  return failures;
};
