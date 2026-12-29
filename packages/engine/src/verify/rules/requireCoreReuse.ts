import type { ReportFailure, ReportWarning } from '../../report/types.js';
import { checkCoreReuse as checkCoreReuseUntyped, normalizeCoreReuseConfig } from '../coreReuseCheck.js';

type CoreReuseFinding = { code: string; file: string; coreFile?: string; message: string; fix: string };
// coreReuseCheck.ts is a byte-identical copy of the dependency-free script and is not type-checked (@ts-nocheck), so the call is typed here.
const checkCoreReuse = checkCoreReuseUntyped as (input: { cwd: string; config: unknown; baseSha: string | null; now: string | null }) => { findings: CoreReuseFinding[] };

/**
 * Opt-in rule: `coreReuse.enabled: true` in playbook.config.json. Runs the same implementation as
 * scripts/core-reuse-check.mjs (packages/engine/src/verify/coreReuseCheck.ts is a byte-identical copy), so the
 * script, CI and verify can never disagree. Only files added versus the diff base are checked.
 */
export const requireCoreReuse = (
  repoRoot: string,
  rawConfig: unknown,
  baseSha?: string,
  now?: string
): { failures: ReportFailure[]; warnings: ReportWarning[] } => {
  const { enabled, config, problems } = normalizeCoreReuseConfig(rawConfig);
  const failures: ReportFailure[] = [];
  const warnings: ReportWarning[] = [];

  if (!enabled) {
    // A present-but-malformed coreReuse value would otherwise switch the rule off silently.
    for (const problem of problems) {
      failures.push({
        id: 'requireCoreReuse',
        message: `config-invalid: ${problem}`,
        evidence: 'playbook.config.json#coreReuse',
        fix: 'Fix the coreReuse block in playbook.config.json (docs/REFERENCE/verify-rules.md, requireCoreReuse).'
      });
    }
    return { failures, warnings };
  }

  if (problems.length > 0) {
    for (const problem of problems) {
      failures.push({
        id: 'requireCoreReuse',
        message: `config-invalid: ${problem}`,
        evidence: 'playbook.config.json#coreReuse',
        fix: 'Fix the coreReuse block in playbook.config.json (docs/REFERENCE/verify-rules.md, requireCoreReuse).'
      });
    }
    return { failures, warnings };
  }

  try {
    const result = checkCoreReuse({ cwd: repoRoot, config, baseSha: baseSha ?? null, now: now ?? null });
    for (const finding of result.findings) {
      failures.push({
        id: 'requireCoreReuse',
        message: `${finding.code}: ${finding.message}`,
        evidence: finding.coreFile ? `${finding.file} ~ ${finding.coreFile}` : finding.file,
        fix: finding.fix
      });
    }
  } catch (error) {
    // An opted-in repo whose base cannot be resolved fails closed (a shallow CI checkout must not pass silently).
    failures.push({
      id: 'requireCoreReuse',
      message: `core-reuse-base-unresolvable: ${error instanceof Error ? error.message : String(error)}`,
      evidence: 'playbook.config.json#coreReuse.base',
      fix: 'Fetch the base ref (git fetch origin, or fetch-depth: 0 in CI), pass verify a base sha, or set coreReuse.base.'
    });
  }
  return { failures, warnings };
};
