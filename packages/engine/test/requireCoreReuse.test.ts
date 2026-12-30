import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { defaultConfig, type PlaybookConfig } from '../src/config/schema.js';
import { getCoreRules } from '../src/rules/coreRules.js';
import { requireCoreReuse } from '../src/verify/rules/requireCoreReuse.js';

// The replay fixture of the Mazer Daily incident is shared with the script test (test/scripts/core-reuse-check.test.mjs).
const fixturePath = path.resolve(__dirname, '../../../test/fixtures/core-reuse/mazer-daily-incident.mjs');
const fixture = (await import(pathToFileURL(fixturePath).href)) as {
  coreFiles: Record<string, string>;
  incidentFiles: Record<string, string>;
  configOnlyFiles: Record<string, string>;
  gameScreenWithDailyMode: string;
  renamedCopyFiles: Record<string, string>;
  unrelatedFiles: Record<string, string>;
  coreReuseConfig: (overrides?: Record<string, unknown>) => Record<string, unknown>;
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });

const write = (dir: string, files: Record<string, string>): void => {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
};

const makeRepo = (): { dir: string; baseSha: string } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-require-core-reuse-'));
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, fixture.coreFiles);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'core');
  const baseSha = git(dir, 'rev-parse', 'HEAD').trim();
  git(dir, 'checkout', '-q', '-b', 'feature');
  return { dir, baseSha };
};

const ruleOf = (coreReuse: unknown) => {
  const config = { ...defaultConfig, ...(coreReuse === undefined ? {} : { coreReuse }) } as PlaybookConfig;
  const rule = getCoreRules(config).find((candidate) => candidate.id === 'requireCoreReuse');
  if (!rule) throw new Error('requireCoreReuse is not registered');
  return rule;
};

describe('requireCoreReuse', () => {
  it('replays the Mazer Daily incident: a second generator and a second screen are failures that name the core', () => {
    const { dir, baseSha } = makeRepo();
    write(dir, fixture.incidentFiles);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'daily');

    const result = ruleOf(fixture.coreReuseConfig()).check({ repoRoot: dir, changedFiles: [], baseSha });
    expect(result.failures.length).toBeGreaterThanOrEqual(3);
    for (const failure of result.failures) {
      expect(failure.id).toBe('requireCoreReuse');
      expect(failure.fix).toMatch(/with config only/);
    }
    const messages = result.failures.map((failure) => failure.message).join('\n');
    expect(messages).toContain('pattern-match');
    expect(messages).toContain('similar-to-core');
    expect(messages).toContain('maze-generator');
    expect(result.failures.map((failure) => failure.evidence)).toContain('src/screens/DailyScreen.tsx');
  });

  it('passes the config-only Daily (existing screen edited, values added, no new core code)', () => {
    const { dir, baseSha } = makeRepo();
    write(dir, { ...fixture.configOnlyFiles, 'src/game/GameScreen.tsx': fixture.gameScreenWithDailyMode });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'daily config');
    expect(ruleOf(fixture.coreReuseConfig()).check({ repoRoot: dir, changedFiles: [], baseSha })).toEqual({ failures: [], warnings: [] });
  });

  it('suppresses a justified file until it expires', () => {
    const { dir, baseSha } = makeRepo();
    const within = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    write(dir, {
      ...fixture.incidentFiles,
      'docs/core-reuse-justifications.json': JSON.stringify([{ file: 'src/**', reason: 'port until the core takes a seed', owner: 'zac', expires: within }])
    });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'daily');
    expect(requireCoreReuse(dir, fixture.coreReuseConfig(), baseSha).failures).toEqual([]);

    // The 180-day horizon: an expiry far in the future (the old way to silence the rule forever) is invalid and suppresses nothing.
    write(dir, { 'docs/core-reuse-justifications.json': JSON.stringify([{ file: 'src/**', reason: 'port', owner: 'zac', expires: '9999-12-31' }]) });
    const forever = requireCoreReuse(dir, fixture.coreReuseConfig(), baseSha);
    expect(forever.failures.some((failure) => failure.message.startsWith('justification-invalid'))).toBe(true);

    write(dir, { 'docs/core-reuse-justifications.json': JSON.stringify([{ file: 'src/**', reason: 'port', owner: 'zac', expires: '2000-01-01' }]) });
    const expired = requireCoreReuse(dir, fixture.coreReuseConfig(), baseSha, '2026-12-29');
    expect(expired.failures.some((failure) => failure.message.startsWith('justification-expired'))).toBe(true);
  });

  it('is opt-in: no coreReuse block, or enabled false, runs nothing and makes no git call', () => {
    const nowhere = path.join(os.tmpdir(), 'playbook-core-reuse-not-a-repo');
    expect(ruleOf(undefined).check({ repoRoot: nowhere, changedFiles: [], baseSha: 'x' })).toEqual({ failures: [] });
    expect(ruleOf({ ...fixture.coreReuseConfig(), enabled: false }).check({ repoRoot: nowhere, changedFiles: [], baseSha: 'x' })).toEqual({ failures: [], warnings: [] });
  });

  it('fails closed on a malformed config instead of switching off silently', () => {
    const { dir, baseSha } = makeRepo();
    const bad = ruleOf({ ...fixture.coreReuseConfig(), cores: [] }).check({ repoRoot: dir, changedFiles: [], baseSha });
    expect(bad.failures.map((failure) => failure.message)).toEqual([expect.stringContaining('config-invalid: coreReuse.cores')]);

    const notObject = ruleOf('yes').check({ repoRoot: dir, changedFiles: [], baseSha });
    expect(notObject.failures[0]?.message).toContain('config-invalid');
  });

  it('fails closed on an unresolvable base, never a silent pass', () => {
    const { dir } = makeRepo();
    const result = requireCoreReuse(dir, fixture.coreReuseConfig({ base: 'origin/missing' }));
    expect(result.warnings).toEqual([]);
    expect(result.failures[0]?.message).toContain('core-reuse-base-unresolvable');
  });

  it('treats a non-boolean enabled value as a config problem, not as off', () => {
    const { dir } = makeRepo();
    for (const enabled of ['true', 1, 'yes']) {
      const result = requireCoreReuse(dir, { ...fixture.coreReuseConfig(), enabled });
      expect(result.failures[0]?.message).toContain('config-invalid: coreReuse.enabled');
    }
  });

  it('treats a missing or null enabled as a config problem too: only an absent coreReuse key is "not opted in"', () => {
    const { dir } = makeRepo();
    const withoutEnabled: Record<string, unknown> = { ...fixture.coreReuseConfig() };
    delete withoutEnabled.enabled;
    for (const raw of [withoutEnabled, { ...fixture.coreReuseConfig(), enabled: null }, null]) {
      const result = requireCoreReuse(dir, raw);
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0]?.message).toContain('config-invalid');
    }
    expect(requireCoreReuse(dir, undefined)).toEqual({ failures: [], warnings: [] });
  });

  it('fails closed on a shallow checkout with no history shared with the base, and the message says how to fix it', () => {
    const origin = makeRepo();
    git(origin.dir, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(origin.dir, 'src/game/boardSize.ts'), `${fixture.coreFiles['src/game/boardSize.ts']}// main moved on
`);
    git(origin.dir, 'commit', '-q', '-am', 'main moves');
    git(origin.dir, 'checkout', '-q', 'feature');
    write(origin.dir, fixture.configOnlyFiles);
    git(origin.dir, 'add', '-A');
    git(origin.dir, 'commit', '-q', '-m', 'feature');
    const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-require-core-reuse-clone-'));
    execFileSync('git', ['clone', '-q', '--depth', '1', '--no-single-branch', '--branch', 'feature', pathToFileURL(origin.dir).href, clone], { stdio: 'ignore' });

    const result = requireCoreReuse(clone, fixture.coreReuseConfig({ base: 'origin/main' }));
    expect(result.warnings).toEqual([]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.message).toContain('core-reuse-base-unresolvable');
    expect(result.failures[0]?.message).toContain('shallow clone');
    expect(result.failures[0]?.fix).toContain('fetch-depth: 0');
    expect(result.failures[0]?.message).toContain(result.failures[0]?.fix ?? 'missing');

    git(clone, 'fetch', '-q', '--unshallow', 'origin');
    git(clone, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    expect(requireCoreReuse(clone, fixture.coreReuseConfig({ base: 'origin/main' }))).toEqual({ failures: [], warnings: [] });
  });

  it('flags a copy whose identifiers were all renamed (shape signal) but not unrelated code', () => {
    const { dir, baseSha } = makeRepo();
    write(dir, fixture.renamedCopyFiles);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'renamed copy');
    const flagged = requireCoreReuse(dir, fixture.coreReuseConfig({ patterns: [] }), baseSha);
    expect(flagged.failures.map((failure) => failure.message.split(':')[0])).toEqual(['similar-shape-to-core']);
    expect(flagged.failures[0]?.evidence).toContain('src/daily/lattice.ts ~ src/maze/generator.ts');

    const clean = makeRepo();
    write(clean.dir, { ...fixture.unrelatedFiles, ...fixture.configOnlyFiles });
    git(clean.dir, 'add', '-A');
    git(clean.dir, 'commit', '-q', '-m', 'unrelated');
    expect(requireCoreReuse(clean.dir, fixture.coreReuseConfig({ patterns: [] }), clean.baseSha)).toEqual({ failures: [], warnings: [] });
  });
});
