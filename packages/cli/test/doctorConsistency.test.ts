import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Doctor must not contradict itself. These tests drive the BUILT CLI against real fixture repos and assert
 * consistency between each emitted finding and the conclusions drawn from it:
 * - a failure domain is reported only when a failing (warning/error) finding backs it;
 * - a message states a condition that is actually true (adoption evidence listed exists on disk);
 * - a risk message's level word agrees with the finding severity;
 * - Playbook's own run output (.playbook/memory/events/runtime) does not make a fresh repo warn about memory.
 */

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const cliEntry = path.join(repoRoot, 'packages', 'cli', 'dist', 'main.js');
const tempRoots: string[] = [];

type Finding = { category: string; severity: 'info' | 'warning' | 'error'; id: string; message: string };
type DoctorJson = {
  status: 'ok' | 'warning' | 'error';
  summary: { errors: number; warnings: number; info: number };
  findings: Finding[];
  failureDomains: string[];
  primaryFailureDomain: string | null;
  domainBlockers: Array<{ domain: string; signal: string; summary: string }>;
  domainNextActions: Array<{ domain: string; action: string }>;
};

const run = (cwd: string, args: string[]) => spawnSync(process.execPath, [cliEntry, ...args], { cwd, encoding: 'utf8', timeout: 120_000 });

const write = (root: string, relativePath: string, content: string): void => {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
};

const git = (cwd: string, args: string[]): void => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
};

/** A clean consumer repo whose module names collide with failure-domain keywords ("runtime", "contract"). */
const makeLowRiskConsumerRepo = (secondCommit: 'with-notes' | 'code-only' = 'with-notes'): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-doctor-consistency-'));
  tempRoots.push(root);
  git(root, ['init', '-q']);
  git(root, ['config', 'user.email', 'playbook@example.com']);
  git(root, ['config', 'user.name', 'Playbook Test']);
  write(root, 'package.json', JSON.stringify({ name: 'consumer-app', version: '1.0.0' }, null, 2));
  write(root, 'playbook.config.json', JSON.stringify({ version: 1 }, null, 2));
  write(root, '.playbookignore', 'dist\n');
  write(root, 'docs/PLAYBOOK_NOTES.md', '# Playbook notes\n');
  write(root, 'README.md', '# consumer app\n');
  write(root, 'AGENTS.md', '# agents\n');
  write(root, 'docs/ARCHITECTURE.md', '# architecture\n');
  write(root, 'src/future-runtime/index.ts', 'export const futureRuntime = 1;\n');
  write(root, 'src/contract-ui/index.ts', 'export const contractUi = 1;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  // A second commit so verify can pick a diff base; code changes need a notes update (requireNotesOnChanges).
  write(root, 'src/contract-ui/more.ts', 'export const more = 1;\n');
  if (secondCommit === 'with-notes') {
    write(root, 'docs/PLAYBOOK_NOTES.md', '# Playbook notes\n\n- added more.ts\n');
  }
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'second']);
  const index = run(root, ['index', '--json']);
  expect(index.status, index.stderr).toBe(0);
  return root;
};

const doctor = (root: string): DoctorJson => {
  const result = run(root, ['doctor', '--json']);
  expect(result.stderr.trim()).toBe('');
  return JSON.parse(result.stdout.replace(/^\uFEFF/u, '')) as DoctorJson;
};

const riskLevelSeverity = { high: 'error', medium: 'warning', low: 'info' } as const;

/** Reusable invariants; apply to ANY doctor report. */
const expectInternallyConsistent = (report: DoctorJson): void => {
  const byId = new Map(report.findings.map((finding) => [finding.id, finding]));

  // Every failure-domain blocker is backed by a finding that is actually failing.
  for (const blocker of report.domainBlockers) {
    const finding = byId.get(blocker.signal);
    expect(finding, `blocker ${blocker.signal} has no finding`).toBeDefined();
    expect(finding?.severity, `blocker ${blocker.signal} rests on a passing finding: ${finding?.message}`).not.toBe('info');
    expect(blocker.summary).toBe(finding?.message);
  }

  // Domain fields agree with each other.
  expect(report.primaryFailureDomain === null).toBe(report.failureDomains.length === 0);
  if (report.primaryFailureDomain !== null) {
    expect(report.failureDomains).toContain(report.primaryFailureDomain);
  }
  expect(new Set(report.failureDomains)).toEqual(new Set(report.domainBlockers.map((blocker) => blocker.domain)));
  expect(report.summary.errors).toBe(report.findings.filter((finding) => finding.severity === 'error').length);
  expect(report.summary.warnings).toBe(report.findings.filter((finding) => finding.severity === 'warning').length);
  expect(report.summary.info).toBe(report.findings.filter((finding) => finding.severity === 'info').length);

  // A report with nothing failing names no failure domain.
  if (report.summary.errors === 0 && report.summary.warnings === 0) {
    expect(report.status).toBe('ok');
    expect(report.primaryFailureDomain).toBeNull();
  }

  // Risk wording matches severity.
  for (const finding of report.findings.filter((entry) => entry.id.startsWith('doctor.risk.module.'))) {
    const level = /risk is (high|medium|low) \(/u.exec(finding.message)?.[1] as keyof typeof riskLevelSeverity | undefined;
    expect(level, finding.message).toBeDefined();
    expect(finding.severity, finding.message).toBe(riskLevelSeverity[level as keyof typeof riskLevelSeverity]);
  }
};

afterAll(() => {
  for (const root of tempRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('doctor output is internally consistent (built CLI, real fixtures)', () => {
  it('names no failure domain for a clean consumer repo with low-risk modules called "runtime"/"contract"', { timeout: 240_000 }, () => {
    const root = makeLowRiskConsumerRepo();
    const report = doctor(root);

    const riskIds = report.findings.filter((finding) => finding.id.startsWith('doctor.risk.module.')).map((finding) => finding.id);
    expect(riskIds).toContain('doctor.risk.module.future-runtime');
    expect(report.findings.find((finding) => finding.id === 'doctor.risk.module.future-runtime')?.severity).toBe('info');

    expect(report.primaryFailureDomain).toBeNull();
    expect(report.failureDomains).toEqual([]);
    expect(report.domainBlockers).toEqual([]);
    expectInternallyConsistent(report);
  });

  it('states adoption evidence that exists on disk, with wording that says so', { timeout: 240_000 }, () => {
    const root = makeLowRiskConsumerRepo();
    const report = doctor(root);

    const profile = report.findings.find((finding) => finding.id === 'doctor.docs.repo-profile.consumer');
    expect(profile).toBeDefined();
    const message = profile?.message ?? '';
    expect(message).toContain('No Playbook product layout detected; Playbook adoption evidence present:');
    expect(message).not.toMatch(/product layout and Playbook adoption evidence found/u);

    const listed = /adoption evidence present: ([^]*?)\.$/u.exec(message)?.[1].split(', ') ?? [];
    expect(listed).toEqual(expect.arrayContaining(['playbook.config.json', '.playbookignore', 'docs/PLAYBOOK_NOTES.md']));
    for (const evidencePath of listed) {
      expect(fs.existsSync(path.join(root, evidencePath)), `${evidencePath} is listed as present but missing`).toBe(true);
    }
  });

  it('does not warn about missing memory artifacts on a fresh repo, even after doctor ran before', { timeout: 240_000 }, () => {
    const root = makeLowRiskConsumerRepo();
    doctor(root);
    const second = doctor(root);

    // Runtime telemetry from the previous commands exists under .playbook/memory/events/runtime ...
    expect(fs.existsSync(path.join(root, '.playbook', 'memory', 'events', 'runtime'))).toBe(true);
    // ... but memory was never built, so the honest finding is "not initialized" (info), not "missing required artifacts".
    const memory = second.findings.filter((finding) => finding.category === 'Memory');
    expect(memory.map((finding) => `${finding.severity} ${finding.id}`)).toEqual(['info doctor.memory.memory-artifacts-absent']);
    expectInternallyConsistent(second);
  });

  it('still reports a failure domain, backed by its own failing finding, when something really fails', { timeout: 240_000 }, () => {
    // Code changed without a notes update: a real verify failure.
    const root = makeLowRiskConsumerRepo('code-only');
    const report = doctor(root);

    const failure = report.findings.find((finding) => finding.id === 'doctor.testing.verify.failure.requireNotesOnChanges');
    expect(failure?.severity).toBe('error');
    expect(report.domainBlockers.map((blocker) => blocker.signal)).toContain('doctor.testing.verify.failure.requireNotesOnChanges');
    expect(report.primaryFailureDomain).toBe('governance_planning');
    expectInternallyConsistent(report);
  });
});
