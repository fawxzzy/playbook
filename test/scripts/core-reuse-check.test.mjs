import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CORE_REUSE_SCHEMA,
  checkCoreReuse,
  globToRegExp,
  jaccard,
  matchesGlob,
  normalizeCoreReuseConfig,
  runCli,
  tokenSet
} from '../../scripts/core-reuse-check.mjs';
import { configOnlyFiles, coreFiles, coreReuseConfig, gameScreenWithDailyMode, incidentFiles } from '../fixtures/core-reuse/mazer-daily-incident.mjs';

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
  assert.equal(check(dir, { patterns: [], similarity: { minTokenJaccard: 1 } }).ok, true);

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
  for (const enabled of ['true', 1]) assert.match(normalizeCoreReuseConfig({ enabled }).problems[0], /enabled must be true or false/);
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
