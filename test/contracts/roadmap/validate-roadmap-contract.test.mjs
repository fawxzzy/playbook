import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const validatorPath = path.join(repoRoot, 'scripts', 'validate-roadmap-contract.mjs');

const createRoadmapFixture = (cwd, commandNames = ['verify']) => {
  const roadmapDir = path.join(cwd, 'docs', 'roadmap');
  const contractsDir = path.join(cwd, 'docs', 'contracts');
  fs.mkdirSync(roadmapDir, { recursive: true });
  fs.mkdirSync(contractsDir, { recursive: true });
  fs.writeFileSync(
    path.join(roadmapDir, 'ROADMAP.json'),
    JSON.stringify(
      {
        schemaVersion: '1.0',
        features: [
          {
            feature_id: 'PB-V08-KNOWLEDGE-COMPACTION-SPEC-001',
            version: 'v0.9',
            title: 'Knowledge Compaction Phase deterministic foundations',
            goal: 'Test fixture',
            commands: commandNames,
            contracts: [],
            tests: [],
            docs: [],
            dependencies: [],
            package_ownership: ['@fawxzzy/playbook'],
            verification_commands: ['node scripts/validate-roadmap-contract.mjs --ci'],
            status: 'in-progress'
          }
        ]
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    path.join(contractsDir, 'command-truth.json'),
    JSON.stringify(
      {
        commandTruth: commandNames.map((name) => ({ name, productFacing: true }))
      },
      null,
      2
    )
  );
};

const runValidator = ({ title = '', body = '', metadataFeatureIds = null, roadmapCommandNames = ['verify'], liveCommandNames = ['verify'] }) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-roadmap-validator-'));
  createRoadmapFixture(tempDir, roadmapCommandNames);

  if (JSON.stringify(liveCommandNames) !== JSON.stringify(roadmapCommandNames)) {
    const contractsDir = path.join(tempDir, 'docs', 'contracts');
    fs.writeFileSync(
      path.join(contractsDir, 'command-truth.json'),
      JSON.stringify({ commandTruth: liveCommandNames.map((name) => ({ name, productFacing: true })) }, null, 2)
    );
  }

  const eventPath = path.join(tempDir, 'event.json');
  fs.writeFileSync(eventPath, JSON.stringify({ pull_request: { title, body } }, null, 2));

  if (metadataFeatureIds) {
    const metadataDir = path.join(tempDir, '.playbook');
    fs.mkdirSync(metadataDir, { recursive: true });
    fs.writeFileSync(path.join(metadataDir, 'pr-metadata.json'), JSON.stringify({ featureIds: metadataFeatureIds }, null, 2));
  }

  return spawnSync('node', [validatorPath, '--ci', '--enforce-pr-feature-id'], {
    cwd: tempDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_EVENT_PATH: eventPath
    }
  });
};

test('passes when PR title contains valid feature_id', () => {
  const result = runValidator({ title: 'PB-V08-KNOWLEDGE-COMPACTION-SPEC-001: update docs' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /roadmap-contract: ok/);
});

test('passes when PR body contains valid feature_id', () => {
  const result = runValidator({ body: 'Feature linkage: PB-V08-KNOWLEDGE-COMPACTION-SPEC-001' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /roadmap-contract: ok/);
});

test('passes with warning when repo metadata artifact contains valid feature_id but PR metadata does not', () => {
  const result = runValidator({
    title: 'No feature id in title',
    body: 'No feature id in body',
    metadataFeatureIds: ['PB-V08-KNOWLEDGE-COMPACTION-SPEC-001']
  });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /warning: pull request title\/body missing roadmap feature_id/);
  assert.match(result.stdout, /roadmap-contract: ok/);
});

test('fails when neither PR metadata nor repo artifact contains valid feature_id', () => {
  const result = runValidator({ title: 'Missing id', body: 'Still missing id' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PR feature-id enforcement failed/);
});

test('ignores invalid repo artifact feature_ids and fails deterministically', () => {
  const result = runValidator({
    title: 'Missing id',
    body: 'Still missing id',
    metadataFeatureIds: ['PB-V99-NON-EXISTENT-001']
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PR feature-id enforcement failed/);
});


test('fails when roadmap includes command not present in command truth contract', () => {
  const result = runValidator({
    title: 'PB-V08-KNOWLEDGE-COMPACTION-SPEC-001: update docs',
    roadmapCommandNames: ['verify', 'ghost-command'],
    liveCommandNames: ['verify']
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unknown live command "ghost-command"/);
});

test('fails when roadmap feature command list contains duplicates', () => {
  const result = runValidator({
    title: 'PB-V08-KNOWLEDGE-COMPACTION-SPEC-001: update docs',
    roadmapCommandNames: ['verify', 'verify'],
    liveCommandNames: ['verify']
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /commands contains duplicate entries: verify/);
});

const runWithFeatureOverrides = (overrides, { files = [] } = {}) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-roadmap-validator-'));
  createRoadmapFixture(tempDir);
  const roadmapFile = path.join(tempDir, 'docs', 'roadmap', 'ROADMAP.json');
  const roadmap = JSON.parse(fs.readFileSync(roadmapFile, 'utf8'));
  Object.assign(roadmap.features[0], overrides);
  fs.writeFileSync(roadmapFile, JSON.stringify(roadmap, null, 2));
  for (const relativePath of files) {
    fs.mkdirSync(path.dirname(path.join(tempDir, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(tempDir, relativePath), 'fixture\n');
  }
  return spawnSync('node', [validatorPath], { cwd: tempDir, encoding: 'utf8' });
};

test('fails when a shipped feature of any roadmap version declares a missing test path', () => {
  const result = runWithFeatureOverrides({
    version: 'v0.3',
    status: 'implemented-hardening',
    tests: ['tests/contracts/does-not-exist.test.ts']
  });
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes('tests references missing path: tests/contracts/does-not-exist.test.ts'), result.stderr);
});

test('fails when an implemented feature declares a missing contract path', () => {
  const result = runWithFeatureOverrides({ status: 'implemented', contracts: ['docs/contracts/NOT_THERE.md'] });
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes('contracts references missing path: docs/contracts/NOT_THERE.md'), result.stderr);
});

test('fails when an in-progress feature declares a command that is not live', () => {
  const result = runWithFeatureOverrides({ version: 'v0.6', status: 'in-progress', commands: ['verify', 'failure'] });
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes('unknown live command "failure"'), result.stderr);
});

test('allows planned features to declare artifacts that do not exist yet', () => {
  const result = runWithFeatureOverrides({
    status: 'planned',
    contracts: ['docs/contracts/FUTURE.md'],
    docs: ['docs/commands/future.md'],
    tests: ['tests/future.test.ts']
  });
  assert.equal(result.status, 0, result.stderr);
});

test('does not treat docs/commands/README.md as a command family', () => {
  const result = runWithFeatureOverrides(
    { status: 'implemented-hardening', docs: ['docs/commands/README.md'] },
    { files: ['docs/commands/README.md'] }
  );
  assert.equal(result.status, 0, result.stderr);
});

const archivedFields = {
  archived_on: '2026-11-27',
  archived_reason: 'No consumer.',
  reopen_when: 'A consumer needs it.'
};

test('accepts an archived feature with all archive fields, even with a command that is not live', () => {
  const result = runWithFeatureOverrides({ status: 'archived', commands: ['verify', 'ghost-command'], tests: ['tests/gone.test.ts'], ...archivedFields });
  assert.equal(result.status, 0, result.stderr);
});

test('fails when an archived feature is missing archived_on, archived_reason or reopen_when', () => {
  for (const field of Object.keys(archivedFields)) {
    const { [field]: _omit, ...partial } = archivedFields;
    const result = runWithFeatureOverrides({ status: 'archived', ...partial });
    assert.notEqual(result.status, 0, field);
    assert.ok(result.stderr.includes('archived status requires'), result.stderr);
    assert.ok(result.stderr.includes(field), result.stderr);
  }
});

test('fails when archived_on is not a YYYY-MM-DD date or a reason is blank', () => {
  assert.notEqual(runWithFeatureOverrides({ status: 'archived', ...archivedFields, archived_on: 'yesterday' }).status, 0);
  assert.notEqual(runWithFeatureOverrides({ status: 'archived', ...archivedFields, reopen_when: '  ' }).status, 0);
});

test('fails when a non-archived feature carries archive fields', () => {
  for (const field of Object.keys(archivedFields)) {
    const result = runWithFeatureOverrides({ status: 'planned', [field]: archivedFields[field] });
    assert.notEqual(result.status, 0, field);
    assert.ok(result.stderr.includes(field + ' is only allowed on a feature with status "archived"'), result.stderr);
  }
});

test('fails on a status outside the closed vocabulary instead of skipping the shipped checks', () => {
  const result = runWithFeatureOverrides({ status: 'implemnted', tests: ['tests/not-there.test.ts'] });
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes('status "implemnted" is not a known status'), result.stderr);
});

const runWithSequencing = (sequencing, featureOverrides = {}) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-roadmap-validator-'));
  createRoadmapFixture(tempDir);
  const roadmapFile = path.join(tempDir, 'docs', 'roadmap', 'ROADMAP.json');
  const roadmap = JSON.parse(fs.readFileSync(roadmapFile, 'utf8'));
  Object.assign(roadmap.features[0], featureOverrides);
  roadmap.implementationSequencing = sequencing;
  fs.writeFileSync(roadmapFile, JSON.stringify(roadmap, null, 2));
  return spawnSync('node', [validatorPath], { cwd: tempDir, encoding: 'utf8' });
};

const ARCHIVED = {
  status: 'archived',
  archived_on: '2026-11-27',
  archived_reason: 'fixture',
  reopen_when: 'fixture'
};

test('fails when implementationSequencing lists an archived feature', () => {
  const result = runWithSequencing({ nextBuildableSlicesInOrder: ['PB-V08-KNOWLEDGE-COMPACTION-SPEC-001'] }, ARCHIVED);
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes('implementationSequencing.nextBuildableSlicesInOrder lists archived feature PB-V08-KNOWLEDGE-COMPACTION-SPEC-001'), result.stderr);
});

test('fails when implementationSequencing lists an unknown feature_id', () => {
  const result = runWithSequencing({ laterPlatformLayers: ['PB-V99-GHOST-001'] });
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes('lists unknown feature_id "PB-V99-GHOST-001"'), result.stderr);
});

test('passes when implementationSequencing lists only live features', () => {
  const result = runWithSequencing({ activeHardening: ['PB-V08-KNOWLEDGE-COMPACTION-SPEC-001'] });
  assert.equal(result.status, 0, result.stderr);
});
