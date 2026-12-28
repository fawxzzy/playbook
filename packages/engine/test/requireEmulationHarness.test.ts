import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/config/schema.js';
import { validateVerifyRulesConfig } from '../src/config/validateVerifyRules.js';
import { getCoreRules } from '../src/rules/coreRules.js';
import {
  EMULATION_DEVICE_CATEGORIES,
  EMULATION_PROBLEM_CODES,
  requireEmulationHarness
} from '../src/verify/rules/requireEmulationHarness.js';

const write = (root: string, rel: string, content: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
};

const makeRoot = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-require-emulation-harness-'));

const MANIFEST = 'docs/emulation-harness.json';
const entry = { manifest: MANIFEST };

const goodManifest = () => ({
  testMode: { enableWith: '?testMode=1 on a non-production build', productionGuard: 'tests/test-mode-off.test.ts', grantsRealEffects: false },
  stateJump: { entry: '?jump=<state-id>', index: 'src/jump-index.json' },
  mockServer: { path: 'scripts/mock-server.mjs', writesLive: false },
  devices: EMULATION_DEVICE_CATEGORIES.map((category) => ({ name: `device ${category}`, category })),
  playthrough: { script: 'scripts/playthrough.mjs', saves: ['screenshots', 'traces'], checks: ['layout-shift', 'console-errors', 'a11y'] }
});

/** A repo whose manifest points at real files. `edit` mutates the manifest before it is written. */
// Tests mutate and delete arbitrary manifest keys, so the draft is deliberately loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ManifestDraft = Record<string, any>;

const makeRepo = (edit?: (manifest: ManifestDraft) => void): string => {
  const root = makeRoot();
  for (const file of ['tests/test-mode-off.test.ts', 'src/jump-index.json', 'scripts/mock-server.mjs', 'scripts/playthrough.mjs']) {
    write(root, file, '// stub\n');
  }
  const manifest: ManifestDraft = goodManifest();
  edit?.(manifest);
  write(root, MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  return root;
};

const codes = (failures: ReturnType<typeof requireEmulationHarness>): string[] => failures.map((failure) => failure.message.split(':')[0]!);

describe('requireEmulationHarness', () => {
  it('passes a complete manifest whose paths exist', () => {
    expect(requireEmulationHarness(makeRepo(), [entry])).toEqual([]);
  });

  it('is off by default: an empty list passes with no manifest, and the core rule makes no read', () => {
    const root = makeRoot();
    expect(defaultConfig.verify.rules.requireEmulationHarness).toEqual([]);
    expect(requireEmulationHarness(root, [])).toEqual([]);
    const rule = getCoreRules(defaultConfig).find((candidate) => candidate.id === 'requireEmulationHarness')!;
    expect(rule.check({ repoRoot: root, baseSha: undefined } as never)).toEqual({ failures: [] });
  });

  it('fails closed with one failure when an opted-in repo has no manifest', () => {
    const root = makeRoot();
    expect(requireEmulationHarness(root, [entry])).toEqual([
      {
        id: 'requireEmulationHarness',
        message: 'manifest-missing: No emulation harness manifest at the configured path.',
        evidence: MANIFEST,
        fix: `Create ${MANIFEST} from docs/templates/emulation-harness.example.json and fill in the real paths.`
      }
    ]);
  });

  it('fails closed on malformed JSON, a non-object manifest and a folder', () => {
    const root = makeRoot();
    write(root, MANIFEST, '{ "testMode": ');
    expect(codes(requireEmulationHarness(root, [entry]))).toEqual(['manifest-invalid-json']);
    write(root, MANIFEST, '[1, 2]\n');
    expect(codes(requireEmulationHarness(root, [entry]))).toEqual(['manifest-not-object']);
    write(root, MANIFEST, 'null');
    expect(codes(requireEmulationHarness(root, [entry]))).toEqual(['manifest-not-object']);
    fs.rmSync(path.join(root, MANIFEST));
    fs.mkdirSync(path.join(root, MANIFEST));
    expect(codes(requireEmulationHarness(root, [entry]))).toEqual(['manifest-missing']);
  });

  it('accepts a manifest saved with a UTF-8 byte order mark', () => {
    const root = makeRepo();
    write(root, MANIFEST, `\uFEFF${JSON.stringify(goodManifest())}`);
    expect(requireEmulationHarness(root, [entry])).toEqual([]);
  });

  it('reports a rule entry without a manifest path', () => {
    const failures = requireEmulationHarness(makeRoot(), [{} as unknown as typeof entry]);
    expect(codes(failures)).toEqual(['manifest-path-invalid']);
    expect(failures[0]?.evidence).toBe('verify.rules.requireEmulationHarness');
  });

  it('fails a missing section and a missing field with the field path as evidence', () => {
    const root = makeRepo((manifest) => {
      delete manifest.mockServer;
      delete manifest.testMode.enableWith;
      manifest.stateJump.entry = '   ';
      delete manifest.devices;
      delete manifest.playthrough.script;
    });
    const failures = requireEmulationHarness(root, [entry]);
    expect(failures.every((failure) => failure.id === 'requireEmulationHarness')).toBe(true);
    expect(codes(failures)).toEqual(Array(failures.length).fill('field-missing'));
    expect(failures.map((failure) => failure.evidence)).toEqual([
      `${MANIFEST}#testMode.enableWith`,
      `${MANIFEST}#stateJump.entry`,
      `${MANIFEST}#mockServer`,
      `${MANIFEST}#devices`,
      `${MANIFEST}#playthrough.script`
    ]);
    for (const failure of failures) expect(failure.fix).toBeTruthy();
  });

  it('fails a path that does not exist, for each of the four path fields', () => {
    const root = makeRepo((manifest) => {
      manifest.testMode.productionGuard = 'tests/nope.test.ts';
      manifest.stateJump.index = 'src/nope.json';
      manifest.mockServer.path = 'scripts/nope.mjs';
      manifest.playthrough.script = 'scripts/nope-playthrough.mjs';
    });
    const failures = requireEmulationHarness(root, [entry]);
    expect(codes(failures)).toEqual(['path-missing', 'path-missing', 'path-missing', 'path-missing']);
    expect(failures.map((failure) => failure.evidence)).toEqual([
      `${MANIFEST}#testMode.productionGuard`,
      `${MANIFEST}#stateJump.index`,
      `${MANIFEST}#mockServer.path`,
      `${MANIFEST}#playthrough.script`
    ]);
  });

  it('rejects path traversal, absolute paths, drive letters and rooted paths even when the target exists', () => {
    const outside = makeRoot();
    write(outside, 'secret.json', '{}\n');
    const bad = [
      '../secret.json',
      'scripts/../../secret.json',
      'scripts\\..\\..\\secret.json',
      path.join(outside, 'secret.json'),
      'C:\\Windows\\win.ini',
      'C:win.ini',
      '/etc/hosts',
      '\\\\server\\share\\x.json',
      'src/jump\0index.json'
    ];
    for (const value of bad) {
      const root = makeRepo((manifest) => {
        manifest.stateJump.index = value;
      });
      const failures = requireEmulationHarness(root, [entry]);
      expect(codes(failures), value).toEqual(['path-outside-repo']);
      expect(failures[0]?.evidence).toBe(`${MANIFEST}#stateJump.index`);
    }
  });

  it('rejects an in-repo path that is a symlink leaving the repo', () => {
    const outside = makeRoot();
    write(outside, 'secret.json', '{}\n');
    const root = makeRepo();
    try {
      fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
    } catch {
      return; // symlinks unavailable on this machine
    }
    write(root, MANIFEST, JSON.stringify({ ...goodManifest(), stateJump: { entry: 'x', index: 'linked/secret.json' } }));
    expect(codes(requireEmulationHarness(root, [entry]))).toEqual(['path-outside-repo']);
  });

  it('rejects a manifest path that leaves the repo', () => {
    const root = makeRoot();
    expect(codes(requireEmulationHarness(root, [{ manifest: '../harness.json' }]))).toEqual(['manifest-path-invalid']);
    expect(codes(requireEmulationHarness(root, [{ manifest: path.join(os.tmpdir(), 'harness.json') }]))).toEqual(['manifest-path-invalid']);
  });

  it('fails when grantsRealEffects or writesLive is not exactly false', () => {
    const root = makeRepo((manifest) => {
      manifest.testMode.grantsRealEffects = true;
      manifest.mockServer.writesLive = 'no';
    });
    const failures = requireEmulationHarness(root, [entry]);
    expect(codes(failures)).toEqual(['test-mode-grants-real-effects', 'mock-server-writes-live']);
    expect(failures[0]?.message).toContain('true');

    const missing = makeRepo((manifest) => {
      delete manifest.testMode.grantsRealEffects;
      delete manifest.mockServer.writesLive;
    });
    expect(codes(requireEmulationHarness(missing, [entry]))).toEqual(['field-missing', 'field-missing']);
  });

  it('fails one failure per missing device category, and malformed device entries', () => {
    const root = makeRepo((manifest) => {
      manifest.devices = manifest.devices.filter((device: { category: string }) => !['ipad', 'standalone'].includes(device.category));
    });
    const failures = requireEmulationHarness(root, [entry]);
    expect(codes(failures)).toEqual(['device-category-missing', 'device-category-missing']);
    expect(failures.map((failure) => failure.message)).toEqual([
      'device-category-missing: No device covers the "ipad" category.',
      'device-category-missing: No device covers the "standalone" category.'
    ]);

    const empty = makeRepo((manifest) => {
      manifest.devices = [];
    });
    expect(requireEmulationHarness(empty, [entry])).toHaveLength(EMULATION_DEVICE_CATEGORIES.length);

    const malformed = makeRepo((manifest) => {
      manifest.devices = [...manifest.devices, 'iPhone', { name: 'x' }, { category: 'ipad' }, null];
    });
    const malformedFailures = requireEmulationHarness(malformed, [entry]);
    expect(codes(malformedFailures)).toEqual(['device-invalid', 'device-invalid', 'device-invalid', 'device-invalid']);
    expect(malformedFailures.map((failure) => failure.evidence)).toEqual([7, 8, 9, 10].map((index) => `${MANIFEST}#devices[${index}]`));
  });

  it('requires screenshots in saves and both layout-shift and console-errors in checks', () => {
    const root = makeRepo((manifest) => {
      manifest.playthrough.saves = ['traces'];
      manifest.playthrough.checks = ['console-errors'];
    });
    const failures = requireEmulationHarness(root, [entry]);
    expect(codes(failures)).toEqual(['playthrough-saves-missing', 'playthrough-check-missing']);
    expect(failures[1]?.message).toBe('playthrough-check-missing: playthrough.checks does not include "layout-shift".');

    const wrongType = makeRepo((manifest) => {
      manifest.playthrough.saves = 'screenshots';
      manifest.playthrough.checks = null;
    });
    expect(codes(requireEmulationHarness(wrongType, [entry]))).toEqual([
      'playthrough-saves-missing',
      'playthrough-check-missing',
      'playthrough-check-missing'
    ]);
  });

  it('checks every entry independently and is deterministic', () => {
    const root = makeRepo();
    write(root, 'apps/web/emulation.json', JSON.stringify({ ...goodManifest(), devices: [] }));
    const entries = [entry, { manifest: 'apps/web/emulation.json' }, { manifest: 'apps/missing.json' }];
    const first = requireEmulationHarness(root, entries);
    expect(first.filter((failure) => failure.evidence?.startsWith('apps/web/emulation.json'))).toHaveLength(EMULATION_DEVICE_CATEGORIES.length);
    expect(first.filter((failure) => failure.evidence === MANIFEST)).toEqual([]);
    expect(first.filter((failure) => failure.evidence === 'apps/missing.json')).toHaveLength(1);
    expect(requireEmulationHarness(root, entries)).toEqual(first);
  });

  it('only ever emits documented problem codes', () => {
    const root = makeRepo((manifest) => {
      manifest.testMode = {};
      manifest.devices = [1];
      manifest.playthrough = { saves: [], checks: [] };
    });
    for (const code of codes(requireEmulationHarness(root, [entry]))) expect(EMULATION_PROBLEM_CODES).toContain(code);
  });

  it('is wired as a core rule and validated as a config list of { manifest }', () => {
    const config = {
      ...defaultConfig,
      verify: { ...defaultConfig.verify, rules: { ...defaultConfig.verify.rules, requireEmulationHarness: [entry] } }
    };
    const rule = getCoreRules(config).find((candidate) => candidate.id === 'requireEmulationHarness')!;
    const root = makeRepo();
    expect(rule.check({ repoRoot: root, baseSha: undefined } as never)).toEqual({ failures: [] });
    expect(codes((rule.check({ repoRoot: makeRoot(), baseSha: undefined } as never) as { failures: never[] }).failures)).toEqual(['manifest-missing']);

    const invalid = validateVerifyRulesConfig({
      ...config,
      verify: { ...config.verify, rules: { ...config.verify.rules, requireEmulationHarness: [{ manifest: 7 }] as never } }
    });
    expect(invalid.issues.map((issue) => issue.key)).toEqual(['verify.rules.requireEmulationHarness[0].manifest']);
    expect(invalid.config.verify.rules.requireEmulationHarness).toEqual([]);
  });
});
