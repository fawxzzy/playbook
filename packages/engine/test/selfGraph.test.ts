import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateRepositoryIndex } from '../src/indexer/repoIndexer.js';
import { HUB_DEPENDENTS_THRESHOLD, queryRisk } from '../src/query/risk.js';

// Pins the self-graph facts of this monorepo (audit 2026-12-26) on a minimal fixture with the same
// workspace shape: scoped package names, packages/<dir> folders and manifest dependencies.
const CORE = '@zachariahredfield/playbook-core';
const ENGINE = '@zachariahredfield/playbook-engine';
const NODE = '@zachariahredfield/playbook-node';
const CLI = '@fawxzzy/playbook';

const writePackage = (repo: string, dir: string, manifest: Record<string, unknown>): void => {
  fs.mkdirSync(path.join(repo, 'packages', dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'packages', dir, 'package.json'), JSON.stringify(manifest));
};

describe('playbook self-graph (fixture with the playbook workspace shape)', () => {
  it('keeps core at packages/core with two dependents, cli depending on core/engine/node, and a threshold-correct hub flag', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-selfgraph-'));
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ private: true }));
    fs.writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n');
    writePackage(repo, 'core', { name: CORE });
    writePackage(repo, 'engine', { name: ENGINE, dependencies: { [CORE]: 'workspace:*' } });
    writePackage(repo, 'node', { name: NODE });
    writePackage(repo, 'cli', {
      name: CLI,
      dependencies: { [CORE]: 'workspace:*', [ENGINE]: 'workspace:*', [NODE]: 'workspace:*' }
    });

    const index = generateRepositoryIndex(repo);
    const core = index.modules.find((entry) => entry.name === CORE);
    const cli = index.modules.find((entry) => entry.name === CLI);

    expect(core?.path).toBe('packages/core');
    expect(cli?.dependencies).toEqual(expect.arrayContaining([CORE, ENGINE, NODE]));

    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(index));
    const risk = queryRisk(repo, CORE);

    expect(risk.signals.directDependencies).toBe(0);
    expect(risk.signals.dependents).toBeGreaterThanOrEqual(2);
    expect(risk.signals.isArchitecturalHub).toBe(risk.signals.dependents >= HUB_DEPENDENTS_THRESHOLD);
  });
});
