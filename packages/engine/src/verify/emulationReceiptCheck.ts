import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { ReportFailure } from '../report/types.js';
import { SUBPROCESS_MAX_BUFFER } from '../util/subprocess.js';
import { DEFAULT_EMULATION_RECEIPT_PATH, parseEmulationReceipt, type EmulationReceiptV1 } from './emulationReceipt.js';
import { isNonEmptyString, isObject, resolveInsideRepo } from './emulationPaths.js';
import { emulationRerunFix, emulationRunHint } from './emulationRunHint.js';

/** Stable problem codes for the receipt check; each failure message starts with one of these. */
export const EMULATION_RECEIPT_PROBLEM_CODES = [
  'receipt-path-invalid',
  'receipt-missing',
  'receipt-invalid-json',
  'receipt-invalid',
  'receipt-manifest-mismatch',
  'receipt-stale',
  'receipt-device-category-missing',
  'receipt-device-failed',
  'receipt-device-engine-mismatch',
  'receipt-cls-over-budget',
  'receipt-console-errors',
  'receipt-exit-status',
  'receipt-screenshot-missing',
  'receipt-screenshot-hash-mismatch'
] as const;

export type EmulationReceiptProblemCode = (typeof EMULATION_RECEIPT_PROBLEM_CODES)[number];

export type EmulationReceiptCheckEntry = {
  manifest: string;
  /** Repo-relative receipt path; default `.playbook/emulation-receipt.json`. */
  receipt?: string;
  /** Git pathspecs whose change after `appSha` makes a receipt stale. Default: the whole repo. */
  uiPaths?: string[];
};

const git = (repoRoot: string, args: string[]): string =>
  execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: SUBPROCESS_MAX_BUFFER });

const posix = (value: string): string => value.replace(/\\/g, '/').replace(/^\.\//, '');

/**
 * Freshness, the simplest deterministic rule: the receipt is current when `appSha` equals HEAD, or when `appSha` is
 * an ancestor of HEAD and nothing matched by `uiPaths` (default: everything) changed between `appSha` and HEAD,
 * ignoring the receipt file and the screenshots it lists (a committed receipt can never name its own commit).
 * Returns a human reason when stale, otherwise null.
 */
const staleReason = (repoRoot: string, receipt: EmulationReceiptV1, receiptPath: string, uiPaths: string[]): string | null => {
  let head: string;
  try {
    head = git(repoRoot, ['rev-parse', 'HEAD']).trim().toLowerCase();
  } catch {
    return 'HEAD could not be resolved (not a git checkout?), so the receipt cannot be tied to this commit.';
  }
  if (receipt.appSha === head) return null;

  try {
    git(repoRoot, ['merge-base', '--is-ancestor', receipt.appSha, head]);
  } catch {
    return `appSha ${receipt.appSha.slice(0, 12)} is not an ancestor of HEAD ${head.slice(0, 12)} (or is not in this checkout; shallow clones need enough depth).`;
  }

  let changed: string[];
  try {
    const pathspec = uiPaths.length > 0 ? uiPaths : ['.'];
    changed = git(repoRoot, ['diff', '--name-only', '-z', receipt.appSha, head, '--', ...pathspec]).split('\0').filter((entry) => entry.length > 0);
  } catch {
    return `the changes between appSha ${receipt.appSha.slice(0, 12)} and HEAD could not be listed.`;
  }
  const ignored = new Set([posix(receiptPath), ...receipt.screenshots.map((shot) => posix(shot.path))]);
  const relevant = changed.map(posix).filter((entry) => !ignored.has(entry));
  if (relevant.length === 0) return null;
  const shown = relevant.slice(0, 3).join(', ');
  return `${relevant.length} file(s) changed since appSha ${receipt.appSha.slice(0, 12)} (${shown}${relevant.length > 3 ? ', ...' : ''}); re-run the playthrough on HEAD.`;
};

/**
 * Checks an `emulation-receipt.v1` receipt for one manifest entry. Reads files and runs read-only git commands;
 * never runs the harness. `requiredCategories` (the standard's seven plus any the manifest declares) must each
 * appear among the receipt's devices. `manifest` (the parsed manifest, optional) lets a finding whose remedy is
 * "run the playthrough again" name the repo's own command (see emulationRunHint.ts); without it the text stays generic.
 */
export const checkEmulationReceipt = (
  repoRoot: string,
  entry: EmulationReceiptCheckEntry,
  requiredCategories: readonly string[],
  manifest?: unknown
): ReportFailure[] => {
  const failures: ReportFailure[] = [];
  const receiptPath = isNonEmptyString(entry.receipt) ? entry.receipt : DEFAULT_EMULATION_RECEIPT_PATH;
  const fail = (code: EmulationReceiptProblemCode, text: string, field: string, fix: string): void => {
    failures.push({
      id: 'requireEmulationHarness',
      message: `${code}: ${text}`,
      evidence: field ? `${receiptPath}#${field}` : receiptPath,
      fix
    });
  };
  const rerun = 'Re-run the playthrough on this commit so it writes a fresh receipt (docs/EMULATION_HARNESS.md).';
  const hint = manifest === undefined ? undefined : emulationRunHint(manifest, entry.manifest, entry.uiPaths ?? []);
  /** Fix text for a finding whose remedy is "run the playthrough again": the manifest's command when it has one, else `generic`. */
  const runFix = (lead: string, generic: string): string => emulationRerunFix(hint, lead, generic);

  const located = resolveInsideRepo(repoRoot, receiptPath);
  if (!located.ok) {
    if (located.code === 'path-outside-repo') {
      fail('receipt-path-invalid', 'The receipt path must be a relative path inside the repo.', '', 'Use a repo-relative "receipt" path without ".." or a drive or root prefix.');
    } else {
      fail('receipt-missing', 'No emulation receipt at the configured path, so nothing proves the harness ran.', '', runFix('', `Run the playthrough so it writes ${receiptPath}. ${rerun}`));
    }
    return failures;
  }

  let parsedJson: unknown;
  try {
    if (!fs.statSync(located.absolute).isFile()) throw new Error('not a file');
    parsedJson = JSON.parse(fs.readFileSync(located.absolute, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    fail('receipt-invalid-json', 'The receipt is not a readable JSON file.', '', runFix('Do not edit the receipt by hand.', `Let the playthrough rewrite ${receiptPath}; do not edit it by hand.`));
    return failures;
  }

  const { receipt, issues } = parseEmulationReceipt(parsedJson);
  if (!receipt) {
    for (const issue of issues) {
      fail('receipt-invalid', issue.message, issue.field, 'Write the receipt with the emulation receipt helper (docs/EMULATION_HARNESS.md); do not edit it by hand.');
    }
    return failures;
  }

  if (posix(receipt.manifest) !== posix(entry.manifest)) {
    fail('receipt-manifest-mismatch', `The receipt was produced from "${receipt.manifest}" but the rule checks "${entry.manifest}".`, 'manifest', runFix(`The playthrough must write a receipt for "${entry.manifest}".`, rerun));
  }

  const stale = staleReason(repoRoot, receipt, receiptPath, entry.uiPaths ?? []);
  if (stale) fail('receipt-stale', `The receipt is stale: ${stale}`, 'appSha', runFix('', rerun));

  for (const category of requiredCategories) {
    const inCategory = receipt.devices.filter((device) => device.category === category);
    if (inCategory.length === 0) {
      fail('receipt-device-category-missing', `No device in the receipt covers the "${category}" category.`, 'devices', runFix(`The manifest declares a "${category}" device, so the receipt must include it; a run limited to some devices or scenarios leaves it out.`, `Run the playthrough on a "${category}" device and include it in the receipt.`));
    }
  }
  receipt.devices.forEach((device, index) => {
    if (!device.passed) {
      fail('receipt-device-failed', `Device "${device.name}" (${device.category}) did not pass.`, `devices[${index}]`, runFix('Fix the failure on that device.', 'Fix the failure on that device and re-run the playthrough.'));
    }
  });
  const webkit = receipt.devices.filter((device) => device.category === 'safari-webkit');
  if (webkit.length > 0 && !webkit.some((device) => device.passed && device.engine.toLowerCase() === 'webkit')) {
    fail('receipt-device-engine-mismatch', 'No passed "safari-webkit" device ran on the webkit engine (Chromium does not prove Safari behaviour).', 'devices', runFix('The safari-webkit device must run on the webkit engine; a partial run or a skipped WebKit launch leaves it out.', 'Run the safari-webkit device with engine "webkit".'));
  }

  if (receipt.cls.value > receipt.cls.budget || !receipt.cls.passed) {
    fail('receipt-cls-over-budget', `Layout shift ${receipt.cls.value} is over the budget ${receipt.cls.budget} (or was recorded as failed).`, 'cls', runFix('Remove the layout shift (reserve space for late content).', 'Remove the layout shift (reserve space for late content) and re-run the playthrough.'));
  }
  if (receipt.consoleErrors > 0) {
    fail('receipt-console-errors', `The playthrough logged ${receipt.consoleErrors} console error(s).`, 'consoleErrors', runFix('Fix the console errors and unhandled rejections.', 'Fix the console errors and unhandled rejections and re-run the playthrough.'));
  }
  if (receipt.exitStatus !== 0) {
    fail('receipt-exit-status', `The playthrough exited with status ${receipt.exitStatus}.`, 'exitStatus', runFix('Make the playthrough pass (exit 0) before relying on the receipt.', 'Make the playthrough pass (exit 0) before relying on the receipt.'));
  }

  receipt.screenshots.forEach((shot, index) => {
    const field = `screenshots[${index}]`;
    const resolved = resolveInsideRepo(repoRoot, shot.path);
    if (!resolved.ok) {
      if (resolved.code === 'path-outside-repo') {
        fail('receipt-path-invalid', `${field}.path points outside the repo: ${shot.path}`, `${field}.path`, 'Screenshots must be repo-relative paths without ".." or a drive or root prefix.');
      } else {
        fail('receipt-screenshot-missing', `Listed screenshot does not exist: ${shot.path}`, `${field}.path`, runFix(`Restore ${shot.path} (or keep it as a CI artifact in the same workspace).`, `Restore ${shot.path} (or keep it as a CI artifact in the same workspace) and re-run the playthrough.`));
      }
      return;
    }
    let digest: string;
    try {
      digest = createHash('sha256').update(fs.readFileSync(resolved.absolute)).digest('hex');
    } catch {
      fail('receipt-screenshot-missing', `Listed screenshot cannot be read: ${shot.path}`, `${field}.path`, runFix(`Restore ${shot.path}.`, `Restore ${shot.path} and re-run the playthrough.`));
      return;
    }
    if (digest !== shot.sha256) {
      fail('receipt-screenshot-hash-mismatch', `Screenshot ${shot.path} does not match its recorded sha256.`, `${field}.sha256`, runFix('The image changed after the receipt was written.', 'The image changed after the receipt was written; re-run the playthrough.'));
    }
  });

  return failures;
};

/** Narrow helper for the rule: reads the manifest's declared device categories (strings only), tolerating a bad manifest. */
export const manifestDeviceCategories = (manifest: unknown): string[] => {
  if (!isObject(manifest) || !Array.isArray(manifest.devices)) return [];
  return manifest.devices.flatMap((device: unknown) => (isObject(device) && isNonEmptyString(device.category) ? [device.category] : []));
};
