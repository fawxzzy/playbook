import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CORE_REUSE_SCHEMA,
  MAX_JUSTIFICATION_DAYS,
  checkCoreReuse,
  globToRegExp,
  jaccard,
  matchesGlob,
  normalizeCoreReuseConfig,
  runCli,
  shapeSet,
  tokenSet
} from '../../scripts/core-reuse-check.mjs';
import { configOnlyFiles, coreFiles, coreReuseConfig, gameScreenWithDailyMode, incidentFiles, renamedCopyFiles, unrelatedFiles } from '../fixtures/core-reuse/mazer-daily-incident.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scriptPath = path.join(root, 'scripts', 'core-reuse-check.mjs');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });

const write = (dir, files) => {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
};

/** A repo whose `main` holds the real core and playbook.config.json; the caller then adds variant files. */
const makeRepo = (config = coreReuseConfig(), extra = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-core-reuse-'));
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, { ...coreFiles, 'playbook.config.json': `${JSON.stringify({ version: 1, coreReuse: config }, null, 2)}\n`, ...extra });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'core');
  git(dir, 'checkout', '-q', '-b', 'feature');
  return dir;
};

const commitAll = (dir) => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'variant');
};

const run = (dir, extra = []) => {
  const result = spawnSync(process.execPath, [scriptPath, '--root', dir, '--now', '2026-12-29', ...extra], { encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
};

const check = (dir, overrides = {}, now = '2026-12-29') => {
  const { config, problems } = normalizeCoreReuseConfig(coreReuseConfig(overrides));
  assert.deepEqual(problems, []);
  return checkCoreReuse({ cwd: dir, config, now });
};

test('replay: the Mazer Daily incident (second generator, second screen, copied core) is flagged and named', () => {
  const dir = makeRepo();
  write(dir, incidentFiles);
  commitAll(dir);

  const result = check(dir);
  assert.equal(result.schema, CORE_REUSE_SCHEMA);
  assert.equal(result.ok, false);
  const byFile = (file) => result.findings.filter((finding) => finding.file === file);

  const generator = byFile('src/daily/dailyMazeCore.ts');
  assert.ok(generator.some((f) => f.code === 'pattern-match' && f.pattern === 'second-generator' && f.core === 'maze-generator'), 'identifier pattern');
  assert.ok(generator.some((f) => f.code === 'pattern-match' && f.symbol === 'dailyMazeToGameMaze'), 'names the declared identifier');
  const similar = generator.find((f) => f.code === 'similar-to-core');
  assert.ok(similar, 'token similarity flags the renamed copy of the generator');
  assert.equal(similar.core, 'maze-generator');
  assert.match(similar.coreFile, /^src\/maze\/generator\.ts/);
  assert.ok(similar.score >= 0.6);
  assert.match(similar.fix, /reuse maze-generator with config only/i);

  const screen = byFile('src/screens/DailyScreen.tsx');
  assert.ok(screen.some((f) => f.pattern === 'second-screen' && f.core === 'game-screen'));
  assert.ok(screen.some((f) => f.pattern === 'second-generator' || f.symbol === 'DailyScreen' || f.code === 'pattern-match'));
});

test('replay: the config-only Daily (existing screen edited, values added, no new core code) passes', () => {
  const dir = makeRepo();
  write(dir, { ...configOnlyFiles, 'src/game/GameScreen.tsx': gameScreenWithDailyMode });
  commitAll(dir);

  const result = check(dir);
  assert.deepEqual(result.findings, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.checked, ['src/daily/dailyConfig.ts']);
});

test('only added files are checked: modifying a core copy-like file or an old file is never a finding', () => {
  const dir = makeRepo(coreReuseConfig(), { 'src/legacy/oldDailyMazeCore.ts': incidentFiles['src/daily/dailyMazeCore.ts'] });
  fs.appendFileSync(path.join(dir, 'src/legacy/oldDailyMazeCore.ts'), '\nexport const touched = 1;\n');
  commitAll(dir);
  const result = check(dir);
  assert.deepEqual(result.checked, []);
  assert.equal(result.ok, true);
});

test('a rename into a watched path is checked; untracked (uncommitted) additions are checked too', () => {
  const dir = makeRepo(coreReuseConfig(), { 'misc/dailyMazeCore.ts': incidentFiles['src/daily/dailyMazeCore.ts'] });
  fs.mkdirSync(path.join(dir, 'src/daily'), { recursive: true });
  git(dir, 'mv', 'misc/dailyMazeCore.ts', 'src/daily/dailyMazeCore.ts');
  commitAll(dir);
  assert.ok(check(dir).findings.some((f) => f.file === 'src/daily/dailyMazeCore.ts'), 'renamed-into file');

  const dir2 = makeRepo();
  write(dir2, incidentFiles);
  assert.ok(check(dir2).findings.some((f) => f.file === 'src/screens/DailyScreen.tsx'), 'untracked file');
});

test('files inside core paths, outside watch paths, or in ignore globs are never checked', () => {
  const dir = makeRepo();
  write(dir, {
    'src/maze/generatorV2.ts': incidentFiles['src/daily/dailyMazeCore.ts'], // inside the core: this IS the core
    'tools/dailyMazeCore.ts': incidentFiles['src/daily/dailyMazeCore.ts'], // outside watch
    'src/daily/dailyMazeCore.test.ts': incidentFiles['src/daily/dailyMazeCore.ts'] // ignored by default
  });
  commitAll(dir);
  assert.deepEqual(check(dir).checked, []);
});

test('similarity alone flags a renamed copy; a high threshold or tiny files do not', () => {
  const dir = makeRepo(coreReuseConfig({ patterns: [] }));
  write(dir, { 'src/daily/seededGrid.ts': incidentFiles['src/daily/dailyMazeCore.ts'].replace('dailyMazeToGameMaze', 'toGame') });
  commitAll(dir);
  const flagged = check(dir, { patterns: [] });
  assert.deepEqual([...new Set(flagged.findings.map((f) => f.code))], ['similar-to-core']);
  // With the token bar out of reach the shape signal still sees the copy (it ignores names), and says so by its own code.
  assert.deepEqual([...new Set(check(dir, { patterns: [], similarity: { minTokenJaccard: 1 } }).findings.map((f) => f.code))], ['similar-shape-to-core']);
  assert.equal(check(dir, { patterns: [], similarity: { minTokenJaccard: 1, minShapeJaccard: 1 } }).ok, false, 'an exact copy has shape 1, which meets even the strictest bar');

  const tiny = makeRepo(coreReuseConfig({ patterns: [] }));
  write(tiny, { 'src/daily/tiny.ts': 'export const a = 1;\n' });
  commitAll(tiny);
  assert.equal(check(tiny, { patterns: [] }).ok, true);
});

test('function-level similarity: one copied function inside a larger new file is flagged', () => {
  const dir = makeRepo(coreReuseConfig({ patterns: [] }));
  const source = coreFiles['src/maze/generator.ts'];
  const copied = source.slice(source.indexOf('export const carvePassages'), source.indexOf('export const generateMaze')).replace('carvePassages', 'walkAndCarve');
  write(dir, { 'src/daily/bigFile.ts': `export const unrelatedOne = 1;

${copied}
export const unrelatedTwo = 2;
` });
  commitAll(dir);
  const result = check(dir, { patterns: [] });
  assert.ok(result.findings.some((f) => f.code === 'similar-to-core' && f.symbol), JSON.stringify(result.findings));
});

test('justification: an unexpired entry with reason and owner suppresses the file and is listed as suppressed', () => {
  const dir = makeRepo();
  write(dir, {
    ...incidentFiles,
    'docs/core-reuse-justifications.json': JSON.stringify([
      { file: 'src/daily/dailyMazeCore.ts', reason: 'Server-seeded daily needs a deterministic port until the core takes a seed', owner: 'zac', expires: '2027-02-01' },
      { file: 'src/screens/DailyScreen.tsx', reason: 'Wraps the core screen for the daily share card', owner: 'zac', expires: '2027-02-01' }
    ])
  });
  commitAll(dir);
  const result = check(dir);
  assert.equal(result.ok, true);
  assert.deepEqual(result.suppressed.map((s) => s.file), ['src/daily/dailyMazeCore.ts', 'src/screens/DailyScreen.tsx']);
  assert.equal(result.suppressed[0].expires, '2027-02-01');
});

test('justification: expired, missing reason, missing owner and bad date are findings and do not suppress', () => {
  const dir = makeRepo();
  const entries = [
    { file: 'src/daily/dailyMazeCore.ts', reason: 'old', owner: 'zac', expires: '2026-12-01' },
    { file: 'src/screens/DailyScreen.tsx', owner: 'zac', expires: '2027-02-01' }
  ];
  write(dir, { ...incidentFiles, 'docs/core-reuse-justifications.json': JSON.stringify({ entries }) });
  commitAll(dir);
  const result = check(dir);
  assert.equal(result.ok, false);
  const codes = (file) => result.findings.filter((f) => f.file === file).map((f) => f.code);
  assert.ok(codes('src/daily/dailyMazeCore.ts').includes('justification-expired'));
  assert.ok(codes('src/daily/dailyMazeCore.ts').includes('pattern-match'), 'the original findings come back');
  assert.ok(codes('src/screens/DailyScreen.tsx').includes('justification-invalid'));
  assert.deepEqual(result.suppressed, []);

  const noOwner = check(dir);
  assert.ok(noOwner.findings.find((f) => f.code === 'justification-invalid').message.includes('reason'));
  fs.writeFileSync(path.join(dir, 'docs/core-reuse-justifications.json'), JSON.stringify([{ file: 'src/**', reason: 'x', owner: 'zac', expires: 'someday' }]));
  assert.ok(check(dir).findings.some((f) => f.code === 'justification-invalid' && /expires/.test(f.message)));
});

test('justification expiry is by date: valid on the expiry day, expired the day after', () => {
  const dir = makeRepo();
  write(dir, { ...incidentFiles, 'docs/core-reuse-justifications.json': JSON.stringify([{ file: 'src/**', reason: 'port', owner: 'zac', expires: '2026-12-31' }]) });
  commitAll(dir);
  assert.equal(check(dir, {}, '2026-12-31').ok, true);
  assert.equal(check(dir, {}, '2027-01-01').ok, false);
});

test('an unreadable justifications file is a finding, never a silent pass', () => {
  const dir = makeRepo();
  write(dir, { ...configOnlyFiles, 'docs/core-reuse-justifications.json': '{not json' });
  commitAll(dir);
  const result = check(dir);
  assert.deepEqual(result.findings.map((f) => f.code), ['justifications-unreadable']);
});

test('CLI: exit 0 clean, 3 on findings, deterministic JSON, human output names the core and the fix', () => {
  const clean = makeRepo();
  write(clean, configOnlyFiles);
  commitAll(clean);
  assert.equal(run(clean).code, 0);

  const bad = makeRepo();
  write(bad, incidentFiles);
  commitAll(bad);
  const first = run(bad, ['--json']);
  const second = run(bad, ['--json']);
  assert.equal(first.code, 3);
  assert.equal(first.stdout, second.stdout, 'deterministic');
  const parsed = JSON.parse(first.stdout);
  assert.equal(parsed.schema, CORE_REUSE_SCHEMA);
  assert.equal(parsed.ok, false);
  const human = run(bad);
  assert.equal(human.code, 3);
  assert.match(human.stdout, /FAIL/);
  assert.match(human.stdout, /maze-generator/);
  assert.match(human.stdout, /with config only/);
});

test('CLI: exit 2 on unusable config or unresolvable base; disabled config skips with exit 0', () => {
  const dir = makeRepo(coreReuseConfig({ cores: [] }));
  const bad = run(dir);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /coreReuse.cores/);

  const noBase = makeRepo(coreReuseConfig({ base: 'origin/does-not-exist' }));
  const missing = run(noBase);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /Cannot resolve base/);

  const off = makeRepo(coreReuseConfig({ enabled: false }));
  write(off, incidentFiles);
  assert.equal(run(off).code, 0);
  assert.match(run(off).stdout, /skipped/);
  assert.equal(runCli(['--bogus']).code, 2);
});

test('config validation reports every problem; regexes are checked at load', () => {
  const { enabled, problems } = normalizeCoreReuseConfig({
    enabled: true,
    cores: [{ id: 'a', paths: [] }],
    patterns: [{ id: 'p', identRegex: '(', message: 'm' }, { id: 'q', message: 'm' }],
    similarity: { minTokenJaccard: 5 }
  });
  assert.equal(enabled, true);
  assert.ok(problems.length >= 4, problems.join(' | '));
  assert.deepEqual(normalizeCoreReuseConfig(undefined).problems, []);
  assert.equal(normalizeCoreReuseConfig({ enabled: false }).enabled, false);
  for (const enabled of ['true', 1]) assert.match(normalizeCoreReuseConfig({ enabled }).problems[0], /enabled must be the boolean true or false/);
});

test('helpers: globs, tokens, jaccard', () => {
  assert.ok(matchesGlob('src/maze/a/b.ts', 'src/maze/**'));
  assert.ok(matchesGlob('src/maze/a/b.ts', 'src/maze'));
  assert.ok(matchesGlob('a.ts', '**/*.ts'));
  assert.ok(matchesGlob('src/x.tsx', 'src/*.{ts,tsx}'));
  assert.ok(!matchesGlob('src/a/x.ts', 'src/*.ts'));
  assert.ok(globToRegExp('**/*.test.*').test('src/a/b.test.ts'));
  const a = tokenSet('// comment ignored\nconst dailyMazeCore = "x" + 12;');
  assert.ok(a.has('daily') && a.has('maze') && a.has('core') && a.has('<str>') && a.has('<num>'));
  assert.ok(!a.has('comment'));
  assert.equal(jaccard(new Set(['a', 'b']), new Set(['b', 'c'])), 1 / 3);
  assert.equal(jaccard(new Set(), new Set(['a'])), 0);
});

test('the engine copy is byte-identical to the script (one implementation); run --sync-engine to refresh it', () => {
  const normalize = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(normalize('packages/engine/src/verify/coreReuseCheck.ts'), normalize('scripts/core-reuse-check.mjs'));
});

// ---------------------------------------------------------------------------------------------------------------
// #113 follow-ups (reviewer P2 findings)

test('follow-up 1: a non-boolean, missing or null coreReuse.enabled is a config error (exit 2), never a silent off', () => {
  for (const enabled of ['true', 'yes', 1, 0, null, {}, []]) {
    const { enabled: on, problems } = normalizeCoreReuseConfig({ enabled, cores: [{ id: 'a', paths: ['src/**'] }] });
    assert.equal(on, false);
    assert.match(problems.join(' '), /coreReuse\.enabled must be the boolean/, `enabled=${JSON.stringify(enabled)}`);
  }
  assert.match(normalizeCoreReuseConfig({ cores: [] }).problems.join(' '), /coreReuse\.enabled is missing/);
  assert.match(normalizeCoreReuseConfig(null).problems.join(' '), /must be an object/);
  assert.deepEqual(normalizeCoreReuseConfig(undefined), { enabled: false, config: null, problems: [] }, 'an absent key is the only way to be not opted in');
  assert.deepEqual(normalizeCoreReuseConfig({ enabled: false }).problems, []);

  for (const bad of [{ enabled: 'true' }, { enabled: 1 }, { cores: coreReuseConfig().cores }]) {
    const dir = makeRepo(coreReuseConfig({ ...bad, ...('enabled' in bad ? {} : { enabled: undefined }) }));
    write(dir, incidentFiles);
    commitAll(dir);
    const result = run(dir);
    assert.equal(result.code, 2, JSON.stringify(bad));
    assert.match(result.stderr, /coreReuse\.enabled/);
  }
});

/** A shallow clone of a repo whose `main` moved after `feature` branched: base resolves but shares no fetched history with HEAD. */
const makeShallowClone = (extra = {}) => {
  const origin = makeRepo(coreReuseConfig({ base: 'origin/main' }));
  git(origin, 'checkout', '-q', 'main');
  fs.writeFileSync(path.join(origin, 'src/game/boardSize.ts'), `${coreFiles['src/game/boardSize.ts']}// moved on\n`);
  git(origin, 'commit', '-q', '-am', 'main moves');
  git(origin, 'checkout', '-q', 'feature');
  write(origin, { ...configOnlyFiles, ...extra });
  commitAll(origin);
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-core-reuse-clone-'));
  execFileSync('git', ['clone', '-q', '--depth', '1', '--no-single-branch', '--branch', 'feature', pathToFileURL(origin).href, clone], { stdio: 'ignore' });
  return { origin, clone };
};

test('follow-up 2: an unresolvable base and a shallow checkout both fail closed with ONE message that says how to fix it', () => {
  const hint = /Fetch full history \(git fetch --unshallow origin, or fetch-depth: 0 in CI\), or set coreReuse\.base/;

  const missing = run(makeRepo(coreReuseConfig({ base: 'origin/does-not-exist' })));
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /Cannot resolve base "origin\/does-not-exist"/);
  assert.match(missing.stderr, hint);

  const { clone } = makeShallowClone();
  const shallow = run(clone);
  assert.equal(shallow.code, 2, `stdout ${shallow.stdout} stderr ${shallow.stderr}`);
  assert.match(shallow.stderr, /shallow clone/);
  assert.match(shallow.stderr, hint);
  assert.throws(() => check(clone, { base: 'origin/main' }), (error) => error.code === 'base-history-missing' && hint.test(error.message) && hint.test(error.fix));
  assert.throws(() => checkCoreReuse({ cwd: clone, config: normalizeCoreReuseConfig(coreReuseConfig({ base: 'origin/main' })).config, baseSha: execFileSync('git', ['rev-parse', 'origin/main'], { cwd: clone, encoding: 'utf8' }).trim() }), /shallow clone/, 'a base sha from verify is checked the same way');

  // The advice works: with full history the same checkout runs and passes.
  git(clone, 'fetch', '-q', '--unshallow', 'origin');
  git(clone, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  const fixed = run(clone);
  assert.equal(fixed.code, 0, `stdout ${fixed.stdout} stderr ${fixed.stderr}`);
});

test('follow-up 3: a copy with EVERY identifier renamed is flagged by the shape signal; unrelated code and the config-only Daily still pass', () => {
  const core = coreFiles['src/maze/generator.ts'];
  const renamed = renamedCopyFiles['src/daily/lattice.ts'];
  assert.ok(jaccard(tokenSet(core), tokenSet(renamed)) < 0.4, 'fixture premise: the token-set signal alone misses this copy');
  assert.ok(jaccard(shapeSet(core), shapeSet(renamed)) >= 0.99, 'fixture premise: the shape is the same');

  const dir = makeRepo(coreReuseConfig({ patterns: [] }));
  write(dir, renamedCopyFiles);
  commitAll(dir);
  const result = check(dir, { patterns: [] });
  assert.equal(result.ok, false);
  assert.deepEqual(result.findings.map((f) => f.code), ['similar-shape-to-core']);
  const [finding] = result.findings;
  assert.equal(finding.core, 'maze-generator');
  assert.match(finding.coreFile, /^src\/maze\/generator\.ts/);
  assert.ok(finding.score >= 0.85);
  assert.match(finding.message, /every identifier, string and number ignored/);
  assert.match(finding.fix, /with config only/);

  // The same file under the Daily incident config (with its patterns) is flagged too, and the CLI exits 3 with the code named.
  const cli = run(dir, ['--json']);
  assert.equal(cli.code, 3);
  assert.ok(JSON.parse(cli.stdout).findings.some((f) => f.code === 'similar-shape-to-core'));

  // A justification suppresses it like any other finding.
  write(dir, { 'docs/core-reuse-justifications.json': JSON.stringify([{ file: 'src/daily/lattice.ts', reason: 'port', owner: 'zac', expires: '2027-02-01' }]) });
  assert.equal(check(dir, { patterns: [] }).ok, true);

  // False-positive guard: real new code with another structure, a tiny file, and the config-only Daily are never flagged.
  const clean = makeRepo(coreReuseConfig({ patterns: [] }));
  write(clean, { ...unrelatedFiles, ...configOnlyFiles, 'src/daily/tiny.ts': 'export const a = 1;\n' });
  commitAll(clean);
  assert.deepEqual(check(clean, { patterns: [] }).findings, []);

  // A copy buried inside a larger unrelated file is still found function by function; the bar is configurable and validated.
  const buried = makeRepo(coreReuseConfig({ patterns: [] }));
  write(buried, { 'src/daily/mixed.ts': renamed.replace('export const makeLattice', unrelatedFiles['src/daily/streak.ts'] + 'export const makeLattice') });
  commitAll(buried);
  const buriedResult = check(buried, { patterns: [] });
  assert.ok(buriedResult.findings.some((f) => f.code === 'similar-shape-to-core' && f.symbol), JSON.stringify(buriedResult.findings));
  assert.match(normalizeCoreReuseConfig({ ...coreReuseConfig(), similarity: { minShapeJaccard: 2 } }).problems.join(' '), /minShapeJaccard must be a number above 0/);
});

test('shapeSet ignores identifiers, strings, numbers and comments; keeps keywords and punctuation', () => {
  const a = 'export const alpha = (one: number, two: string): number => { if (one > 3) return one + 12; return two.length; };';
  const b = '// other\nexport const zed = (q: number, r: string): number => { if (q > 99) return q + 1; return r.size; };';
  assert.deepEqual([...shapeSet(a)], [...shapeSet(b)]);
  assert.notDeepEqual([...shapeSet(a)], [...shapeSet(a.replace('if', 'while'))]);
  assert.ok(shapeSet(a).size > 10);
});

// ---------------------------------------------------------------------------------------------------------------
// #113 follow-ups (reviewer P3 findings: probes G, I2, F)

const dailyCore = 'src/daily/dailyMazeCore.ts';
const dailyScreen = 'src/screens/DailyScreen.tsx';
const justify = (dir, entries) => fs.writeFileSync(path.join(dir, 'docs/core-reuse-justifications.json'), JSON.stringify(entries));
const entry = (file, expires, extra = {}) => ({ file, reason: `reason for ${file}`, owner: 'zac', expires, ...extra });
const addDays = (isoDay, days) => new Date(Date.parse(`${isoDay}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const incidentRepo = (entries) => {
  const dir = makeRepo();
  write(dir, { ...incidentFiles, 'docs/core-reuse-justifications.json': JSON.stringify(entries) });
  commitAll(dir);
  return dir;
};
const codesOf = (result, file) => result.findings.filter((f) => f.file === file).map((f) => f.code);

test('probe G: a broad expired entry never shadows a valid specific one; any unexpired match suppresses', () => {
  // Broad expired entry FIRST (the order that used to win) and again LAST: the outcome must not depend on order.
  for (const entries of [
    [entry('src/**', '2026-12-01'), entry(dailyCore, '2027-02-01'), entry(dailyScreen, '2027-02-01')],
    [entry(dailyCore, '2027-02-01'), entry(dailyScreen, '2027-02-01'), entry('src/**', '2026-12-01')]
  ]) {
    const result = check(incidentRepo(entries));
    assert.equal(result.ok, true, JSON.stringify(result.findings));
    assert.deepEqual(result.suppressed.map((s) => s.file), [dailyCore, dailyScreen]);
    assert.equal(result.suppressed[0].reason, `reason for ${dailyCore}`, 'the specific entry, not the broad one, is credited');
  }
  // Only the expired broad entry covers DailyScreen, so that file still reports the expiry.
  const partial = check(incidentRepo([entry('src/**', '2026-12-01'), entry(dailyCore, '2027-02-01')]));
  assert.deepEqual(partial.suppressed.map((s) => s.file), [dailyCore]);
  assert.ok(codesOf(partial, dailyScreen).includes('justification-expired'));
  assert.deepEqual(codesOf(partial, dailyCore), []);
  // A broad valid entry rescues a file whose specific entry expired (any unexpired match wins).
  const rescued = check(incidentRepo([entry(dailyCore, '2026-12-01'), entry('src/**', '2027-02-01')]));
  assert.equal(rescued.ok, true, JSON.stringify(rescued.findings));
  assert.equal(rescued.suppressed[0].reason, 'reason for src/**');
});

test('probe G: with several valid entries the most specific wins; ties break by later expiry, then file order', () => {
  const specific = check(incidentRepo([entry('src/**', '2027-03-01'), entry('src/daily/**', '2027-03-01'), entry(dailyCore, '2027-03-01'), entry(dailyScreen, '2027-03-01')]));
  assert.equal(specific.suppressed.find((s) => s.file === dailyCore).reason, `reason for ${dailyCore}`);
  const sameSpecificity = (order) => check(incidentRepo(order.map((expires, i) => entry('src/**', expires, { reason: `r${i}-${expires}` })))).suppressed[0];
  assert.equal(sameSpecificity(['2027-02-01', '2027-04-01']).expires, '2027-04-01', 'later expiry wins a tie');
  assert.equal(sameSpecificity(['2027-04-01', '2027-02-01']).expires, '2027-04-01');
  const first = check(incidentRepo([entry('src/**', '2027-02-01', { reason: 'first' }), entry('src/**', '2027-02-01', { reason: 'second' })]));
  assert.equal(first.suppressed[0].reason, 'first', 'identical specificity and expiry: first listed');
});

test('probe I2: an expiry beyond the horizon (9999-12-31) is justification-invalid and never suppresses', () => {
  assert.equal(MAX_JUSTIFICATION_DAYS, 180);
  const forever = check(incidentRepo([entry('src/**', '9999-12-31')]));
  assert.equal(forever.ok, false);
  assert.deepEqual(forever.suppressed, []);
  const invalid = forever.findings.filter((f) => f.code === 'justification-invalid');
  assert.deepEqual(invalid.map((f) => f.file), [dailyCore, dailyScreen]);
  assert.match(invalid[0].message, /180 days/);
  assert.match(invalid[0].message, new RegExp(addDays('2026-12-29', 180)));
  assert.ok(codesOf(forever, dailyCore).includes('pattern-match'), 'the original findings come back');

  // The boundary is inclusive: today + 180 days suppresses, today + 181 does not.
  const edge = addDays('2026-12-29', MAX_JUSTIFICATION_DAYS);
  assert.equal(check(incidentRepo([entry('src/**', edge)])).ok, true);
  assert.equal(check(incidentRepo([entry('src/**', addDays(edge, 1))])).ok, false);
  // The horizon moves with the clock: the same date is fine later, when it is within 180 days.
  assert.equal(check(incidentRepo([entry('src/**', addDays(edge, 1))]), {}, '2026-12-30').ok, true);
});

test('probe I2: bad dates and junk entries stay invalid or ignored and never suppress or crash', () => {
  for (const expires of ['someday', '2026-02-31', '2026-13-01', '', 20270101, null]) {
    const result = check(incidentRepo([entry('src/**', expires)]));
    assert.equal(result.ok, false, String(expires));
    assert.deepEqual(result.suppressed, [], String(expires));
    assert.ok(codesOf(result, dailyCore).includes('justification-invalid'), String(expires));
  }
  for (const junk of [null, 'src/**', 7, [], { file: 7 }, { file: '' }, { reason: 'no file' }]) {
    const result = check(incidentRepo([junk, entry('src/**', '9999-12-31')]));
    assert.equal(result.ok, false);
    assert.deepEqual(result.suppressed, []);
  }
  // A broad invalid entry does not hide a valid specific one either.
  const mixed = check(incidentRepo([entry('src/**', 'someday'), entry(dailyCore, '2027-02-01'), entry(dailyScreen, '2027-02-01')]));
  assert.equal(mixed.ok, true, JSON.stringify(mixed.findings));
});

const renameInto = (dir, from, to) => {
  fs.mkdirSync(path.join(dir, path.dirname(to)), { recursive: true });
  git(dir, 'mv', from, to);
};
const legacyCopy = incidentFiles[dailyCore];

test('probe F: a pure rename of a pre-existing watched file is a move, not a new copy', () => {
  const dir = makeRepo(coreReuseConfig(), { 'src/legacy/oldDailyMazeCore.ts': legacyCopy });
  renameInto(dir, 'src/legacy/oldDailyMazeCore.ts', dailyCore);
  commitAll(dir);
  const result = check(dir);
  assert.deepEqual(result.checked, []);
  assert.equal(result.ok, true, JSON.stringify(result.findings));
});

test('probe F: a near-pure rename (small edit, git R9x) is still a move; a heavy rewrite is checked as new', () => {
  const near = makeRepo(coreReuseConfig(), { 'src/legacy/oldDailyMazeCore.ts': legacyCopy });
  renameInto(near, 'src/legacy/oldDailyMazeCore.ts', dailyCore);
  fs.appendFileSync(path.join(near, dailyCore), '\n// moved into daily/\n');
  commitAll(near);
  assert.deepEqual(check(near).checked, []);

  const rewritten = makeRepo(coreReuseConfig(), { 'src/legacy/oldDailyMazeCore.ts': legacyCopy });
  renameInto(rewritten, 'src/legacy/oldDailyMazeCore.ts', dailyCore);
  const lines = legacyCopy.split('\n');
  const kept = lines.slice(0, Math.ceil(lines.length * 0.6)).join('\n');
  fs.writeFileSync(path.join(rewritten, dailyCore), `${kept}\nexport const rewritten = 1;\n`); // git still pairs it (R5x-R8x), below the move threshold
  commitAll(rewritten);
  const result = check(rewritten);
  assert.deepEqual(result.checked, [dailyCore]);
});

test('probe F: a rename out of the core, out of a non-watched folder, or onto a copy of a file kept in place is still checked', () => {
  const fromCore = makeRepo(coreReuseConfig(), {});
  renameInto(fromCore, 'src/maze/generator.ts', 'src/daily/generatorMoved.ts');
  commitAll(fromCore);
  assert.deepEqual(check(fromCore).checked, ['src/daily/generatorMoved.ts'], 'the core file moved OUT of the core paths');

  const fromOutside = makeRepo(coreReuseConfig(), { 'misc/dailyMazeCore.ts': legacyCopy });
  renameInto(fromOutside, 'misc/dailyMazeCore.ts', dailyCore);
  commitAll(fromOutside);
  assert.ok(check(fromOutside).findings.some((f) => f.file === dailyCore), 'source was never under watch');

  const copied = makeRepo(coreReuseConfig(), { 'src/legacy/oldDailyMazeCore.ts': legacyCopy });
  fs.mkdirSync(path.join(copied, 'src/daily'), { recursive: true });
  fs.writeFileSync(path.join(copied, dailyCore), legacyCopy); // original stays: a genuine copy, git reports an add
  commitAll(copied);
  assert.deepEqual(check(copied).checked, [dailyCore]);
});

test('probe F: the incident replay still flags a genuine copy when a pure rename is in the same change', () => {
  const dir = makeRepo(coreReuseConfig(), { 'src/legacy/unrelated.ts': unrelatedFiles[Object.keys(unrelatedFiles)[0]] });
  renameInto(dir, 'src/legacy/unrelated.ts', 'src/stats/unrelated.ts');
  write(dir, incidentFiles);
  commitAll(dir);
  const result = check(dir);
  assert.ok(!result.checked.includes('src/stats/unrelated.ts'));
  assert.ok(codesOf(result, dailyCore).includes('pattern-match'));
  assert.ok(codesOf(result, dailyScreen).length > 0);
});
