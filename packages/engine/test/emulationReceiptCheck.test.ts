import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/config/schema.js';
import { validateVerifyRulesConfig } from '../src/config/validateVerifyRules.js';
import { getCoreRules } from '../src/rules/coreRules.js';
import { isRepoRelative, resolveInsideRepo } from '../src/verify/emulationPaths.js';
import { EMULATION_RECEIPT_SCHEMA, parseEmulationReceipt, type EmulationReceiptV1 } from '../src/verify/emulationReceipt.js';
import { EMULATION_RECEIPT_PROBLEM_CODES, checkEmulationReceipt } from '../src/verify/emulationReceiptCheck.js';
import { EMULATION_DEVICE_CATEGORIES, requireEmulationHarness } from '../src/verify/rules/requireEmulationHarness.js';

const MANIFEST = 'docs/emulation-harness.json';
const RECEIPT = '.playbook/emulation-receipt.json';
const SHOT = 'test-results/emulation/home.png';
const entry = { manifest: MANIFEST, requireReceipt: true, uiPaths: ['src'] };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();

const write = (root: string, rel: string, content: string | Buffer): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
};

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const PNG = Buffer.from('not-really-a-png-but-bytes');

// Tests mutate arbitrary receipt keys, so the draft is deliberately loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Draft = Record<string, any>;

const goodManifest = () => ({
  testMode: { enableWith: '?testMode=1', productionGuard: 'tests/guard.test.ts', grantsRealEffects: false },
  stateJump: { entry: '?jump=<id>', index: 'src/jump-index.json' },
  mockServer: { path: 'scripts/mock-server.mjs', writesLive: false },
  devices: EMULATION_DEVICE_CATEGORIES.map((category) => ({ name: `device ${category}`, category })),
  playthrough: { script: 'scripts/playthrough.mjs', saves: ['screenshots'], checks: ['layout-shift', 'console-errors'] }
});

const goodReceipt = (appSha: string): Draft => ({
  schema: EMULATION_RECEIPT_SCHEMA,
  appSha,
  createdAt: '2026-12-28T12:00:00.000Z',
  manifest: MANIFEST,
  devices: EMULATION_DEVICE_CATEGORIES.map((category) => ({
    name: `device ${category}`,
    category,
    engine: category === 'safari-webkit' ? 'webkit' : 'chromium',
    passed: true
  })),
  scenarios: ['home'],
  screenshots: [{ path: SHOT, sha256: sha256(PNG) }],
  cls: { value: 0.01, budget: 0.1, passed: true },
  consoleErrors: 0,
  exitStatus: 0
});

/** A real git repo with one commit; the receipt names that commit. `edit` mutates the receipt before it is written. */
const makeRepo = (edit?: (receipt: Draft, root: string) => void): { root: string; head: string } => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-emulation-receipt-'));
  git(root, 'init', '-q');
  for (const file of ['tests/guard.test.ts', 'src/jump-index.json', 'scripts/mock-server.mjs', 'scripts/playthrough.mjs', 'src/app.ts']) {
    write(root, file, '// stub\n');
  }
  write(root, MANIFEST, `${JSON.stringify(goodManifest(), null, 2)}\n`);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'app');
  const head = git(root, 'rev-parse', 'HEAD');
  write(root, SHOT, PNG);
  const receipt = goodReceipt(head);
  edit?.(receipt, root);
  write(root, RECEIPT, `${JSON.stringify(receipt, null, 2)}\n`);
  return { root, head };
};

const codesOf = (failures: Array<{ message: string }>): string[] => failures.map((failure) => failure.message.split(':')[0]!);
const run = (root: string, rule: Draft = entry) => requireEmulationHarness(root, [rule as never]);

describe('requireEmulationHarness requireReceipt', () => {
  it('passes a fresh, green receipt whose screenshots match', () => {
    expect(run(makeRepo().root)).toEqual([]);
  });

  it('is off by default: no receipt is read unless requireReceipt is true', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, RECEIPT));
    expect(run(root, { manifest: MANIFEST })).toEqual([]);
    expect(run(root, { manifest: MANIFEST, requireReceipt: false })).toEqual([]);
    expect(codesOf(run(root))).toEqual(['receipt-missing']);
  });

  it('receipt-missing: no receipt file', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, RECEIPT));
    const failures = run(root);
    expect(codesOf(failures)).toEqual(['receipt-missing']);
    expect(failures[0]!.evidence).toBe(RECEIPT);
  });

  it('receipt-invalid-json: unreadable receipt', () => {
    const { root } = makeRepo();
    write(root, RECEIPT, '{ not json');
    expect(codesOf(run(root))).toEqual(['receipt-invalid-json']);
  });

  it('receipt-invalid: reports every shape problem by field', () => {
    const { root } = makeRepo((receipt) => {
      delete receipt.cls;
      receipt.appSha = 'abc123';
      receipt.consoleErrors = -1;
    });
    const failures = run(root);
    expect(codesOf(failures)).toEqual(['receipt-invalid', 'receipt-invalid', 'receipt-invalid']);
    expect(failures.map((failure) => failure.evidence).sort()).toEqual([`${RECEIPT}#appSha`, `${RECEIPT}#cls`, `${RECEIPT}#consoleErrors`]);
  });

  it('receipt-path-invalid: receipt and screenshot paths cannot leave the repo', () => {
    const { root } = makeRepo();
    expect(codesOf(run(root, { ...entry, receipt: '../outside.json' }))).toEqual(['receipt-path-invalid']);
    const escaped = makeRepo((receipt) => {
      receipt.screenshots = [{ path: '../secret.png', sha256: sha256(PNG) }];
    });
    expect(codesOf(run(escaped.root))).toEqual(['receipt-path-invalid']);
  });

  it('receipt-manifest-mismatch: the receipt came from another manifest', () => {
    const { root } = makeRepo((receipt) => {
      receipt.manifest = 'other/manifest.json';
    });
    expect(codesOf(run(root))).toEqual(['receipt-manifest-mismatch']);
  });

  it('receipt-stale: appSha is not HEAD and a UI file changed since', () => {
    const { root } = makeRepo();
    write(root, 'src/app.ts', '// changed UI\n');
    git(root, 'add', 'src/app.ts');
    git(root, 'commit', '-q', '-m', 'ui change');
    const failures = run(root);
    expect(codesOf(failures)).toEqual(['receipt-stale']);
    expect(failures[0]!.message).toContain('src/app.ts');
  });

  it('receipt-stale: appSha unknown to this checkout (rewritten history or shallow clone)', () => {
    const { root } = makeRepo((receipt) => {
      receipt.appSha = 'a'.repeat(40);
    });
    expect(codesOf(run(root))).toEqual(['receipt-stale']);
  });

  it('receipt-stale: not a git checkout fails closed', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, '.git'), { recursive: true, force: true });
    expect(codesOf(run(root))).toEqual(['receipt-stale']);
  });

  it('stays fresh when only files outside uiPaths changed after appSha', () => {
    const { root } = makeRepo();
    write(root, 'docs/readme.md', 'docs only\n');
    git(root, 'add', 'docs/readme.md');
    git(root, 'commit', '-q', '-m', 'docs');
    expect(run(root)).toEqual([]);
  });

  it('a committed receipt and its screenshots never make themselves stale (uiPaths unset = whole repo)', () => {
    const { root } = makeRepo();
    git(root, 'add', '-f', RECEIPT, SHOT);
    git(root, 'commit', '-q', '-m', 'commit receipt');
    expect(run(root, { manifest: MANIFEST, requireReceipt: true })).toEqual([]);
    write(root, 'src/app.ts', '// changed UI\n');
    git(root, 'add', 'src/app.ts');
    git(root, 'commit', '-q', '-m', 'ui change');
    expect(codesOf(run(root, { manifest: MANIFEST, requireReceipt: true }))).toEqual(['receipt-stale']);
  });

  it('receipt-device-category-missing: a required category was not driven', () => {
    const { root } = makeRepo((receipt) => {
      receipt.devices = receipt.devices.filter((device: Draft) => device.category !== 'ipad');
    });
    const failures = run(root);
    expect(codesOf(failures)).toEqual(['receipt-device-category-missing']);
    expect(failures[0]!.message).toContain('"ipad"');
  });

  it('receipt-device-category-missing: a manifest category beyond the standard seven must be covered too', () => {
    const { root } = makeRepo();
    const manifest = goodManifest() as Draft;
    manifest.devices.push({ name: 'Foldable', category: 'foldable' });
    write(root, MANIFEST, JSON.stringify(manifest));
    git(root, 'add', MANIFEST);
    git(root, 'commit', '-q', '-m', 'foldable');
    write(root, RECEIPT, `${JSON.stringify(goodReceipt(git(root, 'rev-parse', 'HEAD')))}\n`);
    expect(codesOf(run(root))).toEqual(['receipt-device-category-missing']);
  });

  it('receipt-device-failed: a device that did not pass', () => {
    const { root } = makeRepo((receipt) => {
      receipt.devices[2].passed = false;
    });
    expect(codesOf(run(root))).toEqual(['receipt-device-failed']);
  });

  it('receipt-device-engine-mismatch: safari-webkit run on Chromium proves nothing about Safari', () => {
    const { root } = makeRepo((receipt) => {
      receipt.devices.find((device: Draft) => device.category === 'safari-webkit').engine = 'chromium';
    });
    expect(codesOf(run(root))).toEqual(['receipt-device-engine-mismatch']);
  });

  it('receipt-cls-over-budget: value over budget, or a recorded failure', () => {
    const over = makeRepo((receipt) => {
      receipt.cls = { value: 0.25, budget: 0.1, passed: true };
    });
    expect(codesOf(run(over.root))).toEqual(['receipt-cls-over-budget']);
    const recorded = makeRepo((receipt) => {
      receipt.cls.passed = false;
    });
    expect(codesOf(run(recorded.root))).toEqual(['receipt-cls-over-budget']);
  });

  it('receipt-console-errors: any console error fails', () => {
    const { root } = makeRepo((receipt) => {
      receipt.consoleErrors = 2;
    });
    expect(codesOf(run(root))).toEqual(['receipt-console-errors']);
  });

  it('receipt-exit-status: a non-zero playthrough exit fails', () => {
    const { root } = makeRepo((receipt) => {
      receipt.exitStatus = 1;
    });
    expect(codesOf(run(root))).toEqual(['receipt-exit-status']);
  });

  it('receipt-screenshot-missing: a listed screenshot is not on disk', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, SHOT));
    expect(codesOf(run(root))).toEqual(['receipt-screenshot-missing']);
  });

  it('receipt-screenshot-missing: a listed screenshot that cannot be read (a directory in its place)', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, SHOT));
    fs.mkdirSync(path.join(root, SHOT), { recursive: true });
    const failures = run(root);
    expect(codesOf(failures)).toEqual(['receipt-screenshot-missing']);
    expect(failures[0].message).toContain('cannot be read');
  });

  it('receipt-screenshot-hash-mismatch: the image changed after the receipt was written', () => {
    const { root } = makeRepo();
    write(root, SHOT, Buffer.from('swapped image'));
    expect(codesOf(run(root))).toEqual(['receipt-screenshot-hash-mismatch']);
  });

  it('every receipt problem code is exercised above and starts its message', () => {
    const exercised = new Set([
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
    ]);
    expect([...EMULATION_RECEIPT_PROBLEM_CODES].sort()).toEqual([...exercised].sort());
  });

  it('a broken manifest is reported without reading the receipt', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, MANIFEST));
    expect(codesOf(run(root))).toEqual(['manifest-missing']);
  });

  it('checkEmulationReceipt is callable directly with a plain category list', () => {
    const { root } = makeRepo();
    expect(checkEmulationReceipt(root, { manifest: MANIFEST }, ['desktop'])).toEqual([]);
  });
});

describe('emulation receipt wiring', () => {
  it('config validation accepts the new optional fields and rejects wrong types', () => {
    const ok = structuredClone(defaultConfig);
    ok.verify.rules.requireEmulationHarness = [{ manifest: MANIFEST, requireReceipt: true, receipt: RECEIPT, uiPaths: ['src'] }];
    expect(validateVerifyRulesConfig(ok).issues).toEqual([]);

    const bad = structuredClone(defaultConfig);
    bad.verify.rules.requireEmulationHarness = [{ manifest: MANIFEST, requireReceipt: 'yes' as never, uiPaths: 'src' as never }];
    const { issues, config } = validateVerifyRulesConfig(bad);
    expect(issues.map((issue) => issue.key)).toEqual([
      'verify.rules.requireEmulationHarness[0].requireReceipt',
      'verify.rules.requireEmulationHarness[0].uiPaths'
    ]);
    expect(issues[0]!.message).toContain('a boolean');
    expect(config.verify.rules.requireEmulationHarness).toEqual([]);
  });

  it('the core rule passes requireReceipt through to the check', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, RECEIPT));
    const config = structuredClone(defaultConfig);
    config.verify.rules.requireEmulationHarness = [{ manifest: MANIFEST, requireReceipt: true }];
    const rule = getCoreRules(config).find((candidate) => candidate.id === 'requireEmulationHarness')!;
    const result = rule.check({ repoRoot: root, baseSha: undefined } as never);
    expect(codesOf((result as { failures: Array<{ message: string }> }).failures)).toEqual(['receipt-missing']);
  });

  it('parseEmulationReceipt accepts a good receipt and names the bad fields', () => {
    const good = goodReceipt('b'.repeat(40));
    expect(parseEmulationReceipt(good).receipt).toBeDefined();
    const typed: EmulationReceiptV1 = parseEmulationReceipt(good).receipt!;
    expect(typed.schema).toBe('emulation-receipt.v1');
    expect(parseEmulationReceipt({ ...good, schema: 'x', scenarios: [] }).issues.map((issue) => issue.field)).toEqual(['schema', 'scenarios']);
    expect(parseEmulationReceipt([]).issues[0]!.field).toBe('');
  });

  it('emulationPaths keeps the traversal rules shared by the manifest and receipt checks', () => {
    expect(isRepoRelative('a/b.png')).toBe(true);
    expect(isRepoRelative('../a')).toBe(false);
    expect(isRepoRelative('C:\\a')).toBe(false);
    const { root } = makeRepo();
    expect(resolveInsideRepo(root, 'nope.txt')).toEqual({ ok: false, code: 'path-missing' });
    expect(resolveInsideRepo(root, '..\\x')).toEqual({ ok: false, code: 'path-outside-repo' });
  });
});

describe('isRepoRelative separators', () => {
  it('treats a backslash as a separator on every platform so a backslash traversal is rejected', () => {
    expect(isRepoRelative('scripts\\..\\..\\secret.json')).toBe(false);
    expect(isRepoRelative('..\\x')).toBe(false);
    expect(isRepoRelative('a/../b')).toBe(false);
    expect(isRepoRelative('scripts/playthrough.mjs')).toBe(true);
  });
});

describe('receipt findings name the manifest playthrough command', () => {
  const MAZER_COMMAND = 'node scripts/test-harness/run.mjs --preset default --scenario all';
  const GENERIC = 'Re-run the playthrough on this commit so it writes a fresh receipt (docs/EMULATION_HARNESS.md).';
  const withPlaythrough = (playthrough: Draft | null) => (root: string): void => {
    const manifest = goodManifest() as Draft;
    if (playthrough) manifest.playthrough = { ...manifest.playthrough, ...playthrough };
    write(root, MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  };
  /** One repo per receipt-* code whose remedy is "run the playthrough again"; `mutate` leaves the repo in that state. */
  const RERUN_CODES: Array<{ code: string; build: () => string }> = [
    { code: 'receipt-missing', build: () => { const { root } = makeRepo(); fs.rmSync(path.join(root, RECEIPT)); return root; } },
    { code: 'receipt-invalid-json', build: () => { const { root } = makeRepo(); write(root, RECEIPT, '{ not json'); return root; } },
    { code: 'receipt-manifest-mismatch', build: () => makeRepo((receipt) => { receipt.manifest = 'other/manifest.json'; }).root },
    {
      code: 'receipt-stale',
      build: () => {
        const { root } = makeRepo();
        write(root, 'src/app.ts', '// changed UI\n');
        git(root, 'add', 'src/app.ts');
        git(root, 'commit', '-q', '-m', 'ui change');
        return root;
      }
    },
    { code: 'receipt-device-failed', build: () => makeRepo((receipt) => { receipt.devices[0].passed = false; }).root },
    { code: 'receipt-cls-over-budget', build: () => makeRepo((receipt) => { receipt.cls = { value: 0.5, budget: 0.1, passed: false }; }).root },
    { code: 'receipt-console-errors', build: () => makeRepo((receipt) => { receipt.consoleErrors = 2; }).root },
    { code: 'receipt-exit-status', build: () => makeRepo((receipt) => { receipt.exitStatus = 1; }).root },
    { code: 'receipt-screenshot-missing', build: () => { const { root } = makeRepo(); fs.rmSync(path.join(root, SHOT)); return root; } },
    { code: 'receipt-device-category-missing', build: () => makeRepo((receipt) => { receipt.devices = receipt.devices.filter((d: Draft) => d.category !== 'ipad'); }).root },
    { code: 'receipt-device-engine-mismatch', build: () => makeRepo((receipt) => { receipt.devices.find((d: Draft) => d.category === 'safari-webkit').engine = 'chromium'; }).root },
    { code: 'receipt-screenshot-hash-mismatch', build: () => { const { root } = makeRepo(); write(root, SHOT, 'changed'); return root; } }
  ];
  /** Codes whose remedy is something else (a config or receipt-shape change): the text must not gain a command. */
  const OTHER_CODES: Array<{ code: string; build: () => string }> = [
    { code: 'receipt-path-invalid', build: () => makeRepo().root },
    { code: 'receipt-invalid', build: () => makeRepo((receipt) => { delete receipt.cls; }).root }
  ];
  const findOf = (root: string, code: string) => {
    const rule = code === 'receipt-path-invalid' ? { ...entry, receipt: '../outside.json' } : entry;
    const found = run(root, rule).find((failure) => failure.message.startsWith(`${code}:`));
    expect(found, `${code} should fire`).toBeDefined();
    return found!;
  };

  it('every re-run code ends its Fix on the Mazer-shaped playthrough.command and gives the order advice', () => {
    for (const { code, build } of RERUN_CODES) {
      const root = build();
      withPlaythrough({ command: MAZER_COMMAND })(root);
      const fix = findOf(root, code).fix!;
      expect(fix, code).toContain('Run in THIS worktree, after your last commit under src and before verify:');
      expect(fix, code).toContain('A later commit under src makes the receipt stale again.');
      expect(fix.endsWith(MAZER_COMMAND), code).toBe(true);
    }
  });

  it('a script-only manifest (the template shape) gets `node <script>`', () => {
    for (const { code, build } of RERUN_CODES) {
      const root = build();
      withPlaythrough(null)(root);
      expect(findOf(root, code).fix!.endsWith('node scripts/playthrough.mjs'), code).toBe(true);
    }
  });

  it('a manifest with neither field keeps today\'s generic text', () => {
    const root = RERUN_CODES[0]!.build();
    const manifest = goodManifest() as Draft;
    delete manifest.playthrough.script;
    write(root, MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
    expect(findOf(root, 'receipt-missing').fix).toBe(`Run the playthrough so it writes ${RECEIPT}. ${GENERIC}`);
  });

  it('an oversized or multi-line command is not printed; the generic text points at the manifest', () => {
    for (const command of ['node a.mjs\nnode b.mjs', `node ${'x'.repeat(400)}`]) {
      const root = RERUN_CODES[0]!.build();
      withPlaythrough({ command })(root);
      const fix = findOf(root, 'receipt-missing').fix!;
      expect(fix).toBe(`Run the playthrough so it writes ${RECEIPT}. ${GENERIC} (See playthrough in ${MANIFEST}.)`);
    }
  });

  it('codes whose remedy is not "run it again" never gain the command', () => {
    for (const { code, build } of OTHER_CODES) {
      const root = build();
      withPlaythrough({ command: MAZER_COMMAND })(root);
      expect(findOf(root, code).fix, code).not.toContain(MAZER_COMMAND);
    }
  });

  it('the hint changes only Fix text: codes, ids, messages and evidence match a manifest with no command', () => {
    for (const { build } of RERUN_CODES) {
      const root = build();
      const before = run(root);
      withPlaythrough({ command: MAZER_COMMAND })(root);
      const after = run(root);
      const strip = (failures: typeof before) => failures.map((failure) => ({ ...failure, fix: undefined }));
      expect(strip(after)).toEqual(strip(before));
    }
  });

  it('checkEmulationReceipt called without a manifest keeps the generic text (API compatible)', () => {
    const { root } = makeRepo();
    fs.rmSync(path.join(root, RECEIPT));
    const [failure] = checkEmulationReceipt(root, entry, EMULATION_DEVICE_CATEGORIES);
    expect(failure!.fix).toBe(`Run the playthrough so it writes ${RECEIPT}. ${GENERIC}`);
  });
});
