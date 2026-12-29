import * as engine from '@zachariahredfield/playbook-engine';
import type { VerifyReport } from '../commands/verify.js';
import type { FixHandler } from './fixes.js';
import { notesEmptyRule } from '../rules/verify/notesEmptyRule.js';
import { notesMissingRule } from '../rules/verify/notesMissingRule.js';
import { requireNotesOnChangesRule } from '../rules/verify/requireNotesOnChangesRule.js';
import { testsRequiredRule } from '../rules/verify/testsRequiredRule.js';
import { protectedDocGovernanceRule } from '../rules/verify/protectedDocGovernanceRule.js';
import { releaseVersionGovernanceRule } from '../rules/verify/releaseVersionGovernanceRule.js';
import { migrationsAppendOnlyRule } from '../rules/verify/migrationsAppendOnlyRule.js';
import { generatedFilesInSyncRule } from '../rules/verify/generatedFilesInSyncRule.js';
import { requireTestRegistrationRule } from '../rules/verify/requireTestRegistrationRule.js';
import { requireEmulationHarnessRule } from '../rules/verify/requireEmulationHarnessRule.js';
import { requireCoreReuseRule } from '../rules/verify/requireCoreReuseRule.js';
import { requireAgentEntryRule } from '../rules/verify/requireAgentEntryRule.js';

export type VerifyFailure = VerifyReport['failures'][number];

export type VerifyRule = {
  id: string;
  description: string;
  check: (ctx: { failure: VerifyFailure }) => boolean;
  policy?: {
    id: string;
    description?: string;
  };
  fix?: FixHandler;
  explanation?: string;
  remediation?: string[];
};

export type RuleSource = 'core' | 'plugin' | 'legacy-plugin';

export type RuleListingEntry = {
  id: string;
  description: string;
  explanation?: string;
  source: RuleSource;
};

export const coreVerifyRules: VerifyRule[] = [notesMissingRule, notesEmptyRule, requireNotesOnChangesRule, testsRequiredRule, protectedDocGovernanceRule, releaseVersionGovernanceRule, migrationsAppendOnlyRule, generatedFilesInSyncRule, requireTestRegistrationRule, requireEmulationHarnessRule, requireCoreReuseRule, requireAgentEntryRule];

// Engine plugin rule shape (docs/contracts/PLUGIN_CONTRACT_V1.md). Typed structurally because the
// engine package types are declared loosely for the CLI build.
type EnginePluginRule = {
  id: string;
  description: string;
  policy?: VerifyRule['policy'];
  fix?: unknown;
  explanation?: string;
  remediation?: string[];
  matchesFailure?: (failure: VerifyFailure) => boolean;
};

type EngineRuleCatalog = {
  entries: Array<{ rule: EnginePluginRule; source: RuleSource }>;
  notices: string[];
};

// Each notice is printed once per process, to stderr only, so --json stdout stays byte-compatible.
const printedNotices = new Set<string>();
const emitNotices = (notices: string[]): void => {
  for (const notice of notices) {
    if (printedNotices.has(notice)) continue;
    printedNotices.add(notice);
    console.error(`playbook: ${notice}`);
  }
};

const toVerifyRule = (rule: EnginePluginRule): VerifyRule => ({
  id: rule.id,
  description: rule.description,
  check: ({ failure }) => (rule.matchesFailure ? Boolean(rule.matchesFailure(failure)) : failure.id === rule.id),
  policy: rule.policy,
  fix: rule.fix as FixHandler | undefined,
  explanation: rule.explanation,
  remediation: rule.remediation
});

const loadCatalog = async (cwd: string): Promise<EngineRuleCatalog | undefined> => {
  try {
    const { config } = await Promise.resolve(engine.loadConfig(cwd));
    const catalog = engine.loadRuleCatalog(cwd, config) as EngineRuleCatalog;
    emitNotices(catalog.notices);
    return catalog;
  } catch (error) {
    emitNotices([`Plugin rules unavailable (${error instanceof Error ? error.message : String(error)}); using built-in rules only.`]);
    return undefined;
  }
};

type RuleSources = { guidance: VerifyRule[]; listing: RuleListingEntry[] };

/**
 * The one CLI entry to rule discovery. Everything is read through the engine rule catalog
 * (`engine.loadRuleCatalog`), the same path engine `verify`/`plan` execute. Plugin rules come first
 * (matching the previous precedence), then the CLI's built-in guidance rules. No other CLI module
 * may discover or import plugins.
 */
const loadRuleSources = async (cwd: string): Promise<RuleSources> => {
  const catalog = await loadCatalog(cwd);
  const pluginEntries = (catalog?.entries ?? []).filter((entry) => entry.source !== 'core');

  const guidance: VerifyRule[] = [];
  const listing: RuleListingEntry[] = [];
  const seen = new Set<string>();

  const add = (rule: VerifyRule, source: RuleSource): void => {
    if (seen.has(rule.id)) return;
    seen.add(rule.id);
    guidance.push(rule);
    listing.push({
      id: rule.id,
      description: rule.description,
      ...(rule.explanation ? { explanation: rule.explanation } : {}),
      source
    });
  };

  for (const entry of pluginEntries) add(toVerifyRule(entry.rule), entry.source);
  for (const rule of coreVerifyRules) add(rule, 'core');

  // Engine core rules without CLI guidance are listed, but never used to explain failures.
  for (const entry of catalog?.entries ?? []) {
    if (entry.source !== 'core' || seen.has(entry.rule.id)) continue;
    seen.add(entry.rule.id);
    listing.push({
      id: entry.rule.id,
      description: entry.rule.description,
      ...(entry.rule.explanation ? { explanation: entry.rule.explanation } : {}),
      source: 'core'
    });
  }

  return { guidance, listing };
};

/** Rules used to explain, gate (policy) and fix reported verify failures. */
export const loadVerifyRules = async (cwd: string): Promise<VerifyRule[]> => (await loadRuleSources(cwd)).guidance;

/** Every verify rule known to the engine and the CLI, tagged with where it came from. */
export const loadRuleListing = async (cwd: string): Promise<RuleListingEntry[]> => (await loadRuleSources(cwd)).listing;
