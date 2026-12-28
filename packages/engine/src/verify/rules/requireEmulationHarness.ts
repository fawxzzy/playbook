import fs from 'node:fs';
import path from 'node:path';
import type { ReportFailure } from '../../report/types.js';

export type RequireEmulationHarnessRule = {
  /** Repo-relative path of the emulation harness manifest (JSON). One entry per app or package. */
  manifest: string;
};

/** Device categories a manifest must cover. Extra categories are allowed. */
export const EMULATION_DEVICE_CATEGORIES = [
  'iphone-small',
  'iphone-large',
  'ipad',
  'android',
  'desktop',
  'safari-webkit',
  'standalone'
] as const;

export const EMULATION_REQUIRED_CHECKS = ['layout-shift', 'console-errors'] as const;
export const EMULATION_REQUIRED_SAVES = ['screenshots'] as const;

/** Stable problem codes; each failure message starts with one of these. */
export const EMULATION_PROBLEM_CODES = [
  'manifest-path-invalid',
  'manifest-missing',
  'manifest-invalid-json',
  'manifest-not-object',
  'field-missing',
  'path-outside-repo',
  'path-missing',
  'test-mode-grants-real-effects',
  'mock-server-writes-live',
  'device-invalid',
  'device-category-missing',
  'playthrough-saves-missing',
  'playthrough-check-missing'
] as const;

export type EmulationProblemCode = (typeof EMULATION_PROBLEM_CODES)[number];

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** Lexical check: relative, no `..` segment, no drive letter, no UNC or rooted path, no NUL. */
const isRepoRelative = (value: string): boolean => {
  if (value.includes('\0')) return false;
  if (path.isAbsolute(value) || path.win32.isAbsolute(value) || path.posix.isAbsolute(value)) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  return !value.split(/[\\/]+/).includes('..');
};

const isInside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

type Resolved = { ok: true; absolute: string } | { ok: false; code: 'path-outside-repo' | 'path-missing' };

/** Resolves a repo-relative path; rejects traversal, absolute paths and symlinks that leave the repo. */
const resolveInsideRepo = (repoRoot: string, relative: string): Resolved => {
  if (!isRepoRelative(relative)) return { ok: false, code: 'path-outside-repo' };
  const absolute = path.resolve(repoRoot, relative);
  if (!isInside(path.resolve(repoRoot), absolute)) return { ok: false, code: 'path-outside-repo' };
  if (!fs.existsSync(absolute)) return { ok: false, code: 'path-missing' };
  try {
    if (!isInside(fs.realpathSync(repoRoot), fs.realpathSync(absolute))) return { ok: false, code: 'path-outside-repo' };
  } catch {
    return { ok: false, code: 'path-missing' };
  }
  return { ok: true, absolute };
};

const evidenceOf = (manifest: string, field: string): string => `${manifest}#${field}`;

/**
 * Opt-in rule: every app must ship a machine-checkable emulation harness manifest so it can be driven on any
 * device without a person (test mode that is off in production, a state jump, a mock server, a device matrix
 * and a scripted playthrough). The rule only reads the manifest and checks that the paths it names exist inside
 * the repo; it never runs the harness. With no configured entry the check is a no-op, so repos that do not opt
 * in see no change. For a repo that opted in a malformed manifest fails closed: every problem is one failure.
 */
export const requireEmulationHarness = (repoRoot: string, rules: RequireEmulationHarnessRule[]): ReportFailure[] => {
  const failures: ReportFailure[] = [];

  for (const rule of rules) {
    const manifestPath = isObject(rule) && typeof rule.manifest === 'string' ? rule.manifest : '';
    const fail = (code: EmulationProblemCode, text: string, field: string, fix: string): void => {
      failures.push({
        id: 'requireEmulationHarness',
        message: `${code}: ${text}`,
        evidence: field ? evidenceOf(manifestPath, field) : manifestPath,
        fix
      });
    };

    if (!manifestPath.trim()) {
      failures.push({
        id: 'requireEmulationHarness',
        message: 'manifest-path-invalid: The rule entry has no "manifest" path.',
        evidence: 'verify.rules.requireEmulationHarness',
        fix: 'Set "manifest" to the repo-relative path of the emulation harness manifest, for example docs/emulation-harness.json.'
      });
      continue;
    }

    const located = resolveInsideRepo(repoRoot, manifestPath);
    if (!located.ok) {
      if (located.code === 'path-outside-repo') {
        fail('manifest-path-invalid', 'The manifest path must be a relative path inside the repo.', '', 'Use a repo-relative manifest path without ".." or a drive or root prefix.');
      } else {
        fail('manifest-missing', 'No emulation harness manifest at the configured path.', '', `Create ${manifestPath} from docs/templates/emulation-harness.example.json and fill in the real paths.`);
      }
      continue;
    }

    let manifest: unknown;
    try {
      if (!fs.statSync(located.absolute).isFile()) throw new Error('not a file');
      manifest = JSON.parse(fs.readFileSync(located.absolute, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      const notFile = error instanceof Error && error.message === 'not a file';
      fail(
        notFile ? 'manifest-missing' : 'manifest-invalid-json',
        notFile ? 'The manifest path is not a file.' : 'The manifest is not valid JSON.',
        '',
        notFile ? `Point "manifest" at a JSON file, not a folder.` : `Fix the JSON syntax in ${manifestPath}.`
      );
      continue;
    }
    if (!isObject(manifest)) {
      fail('manifest-not-object', 'The manifest must be a JSON object.', '', 'Make the manifest a JSON object with testMode, stateJump, mockServer, devices and playthrough.');
      continue;
    }

    const section = (name: string): JsonObject | undefined => {
      const value = manifest[name];
      if (isObject(value)) return value;
      fail('field-missing', `"${name}" is missing or not an object.`, name, `Add a "${name}" object (see docs/templates/emulation-harness.example.json).`);
      return undefined;
    };

    const text = (parent: JsonObject, parentName: string, key: string, what: string): void => {
      if (!isNonEmptyString(parent[key])) {
        fail('field-missing', `"${parentName}.${key}" must be a non-empty string.`, `${parentName}.${key}`, `Set ${parentName}.${key} to ${what}.`);
      }
    };

    const repoPath = (parent: JsonObject, parentName: string, key: string, what: string): void => {
      const field = `${parentName}.${key}`;
      const value = parent[key];
      if (!isNonEmptyString(value)) {
        fail('field-missing', `"${field}" must be a repo-relative path.`, field, `Set ${field} to ${what}.`);
        return;
      }
      const resolved = resolveInsideRepo(repoRoot, value);
      if (resolved.ok) return;
      if (resolved.code === 'path-outside-repo') {
        fail('path-outside-repo', `"${field}" points outside the repo: ${value}`, field, `Use a repo-relative path without ".." or a drive or root prefix for ${field}.`);
      } else {
        fail('path-missing', `"${field}" names a path that does not exist: ${value}`, field, `Create ${value} or correct ${field} to ${what}.`);
      }
    };

    const falseFlag = (parent: JsonObject, parentName: string, key: string, code: EmulationProblemCode, why: string): void => {
      const field = `${parentName}.${key}`;
      if (parent[key] === false) return;
      if (parent[key] === undefined) {
        fail('field-missing', `"${field}" must be declared as false.`, field, `Set ${field} to false (${why}).`);
        return;
      }
      fail(code, `"${field}" must be false but is ${JSON.stringify(parent[key])}.`, field, `Set ${field} to false and make the harness honour it (${why}).`);
    };

    const testMode = section('testMode');
    if (testMode) {
      text(testMode, 'testMode', 'enableWith', 'how test mode is switched on, for example a build flag or a URL parameter');
      repoPath(testMode, 'testMode', 'productionGuard', 'the file or test that proves test mode is off for real users');
      falseFlag(testMode, 'testMode', 'grantsRealEffects', 'test-mode-grants-real-effects', 'test mode must never grant real purchases, rewards or data');
    }

    const stateJump = section('stateJump');
    if (stateJump) {
      text(stateJump, 'stateJump', 'entry', 'how to jump straight to a screen or state, for example a URL parameter');
      repoPath(stateJump, 'stateJump', 'index', 'the file that lists every jumpable screen or state');
    }

    const mockServer = section('mockServer');
    if (mockServer) {
      repoPath(mockServer, 'mockServer', 'path', 'the mock server entry file or folder');
      falseFlag(mockServer, 'mockServer', 'writesLive', 'mock-server-writes-live', 'the mock server must never write to live data');
    }

    const devices = manifest.devices;
    if (!Array.isArray(devices)) {
      fail('field-missing', '"devices" must be an array of { name, category } entries.', 'devices', `Add a "devices" array that covers ${EMULATION_DEVICE_CATEGORIES.join(', ')}.`);
    } else {
      const covered = new Set<string>();
      devices.forEach((device: unknown, index: number) => {
        if (isObject(device) && isNonEmptyString(device.name) && isNonEmptyString(device.category)) {
          covered.add(device.category);
          return;
        }
        fail('device-invalid', `devices[${index}] must be an object with a non-empty "name" and "category".`, `devices[${index}]`, `Give devices[${index}] a "name" and one of the categories: ${EMULATION_DEVICE_CATEGORIES.join(', ')}.`);
      });
      for (const category of EMULATION_DEVICE_CATEGORIES) {
        if (covered.has(category)) continue;
        fail('device-category-missing', `No device covers the "${category}" category.`, 'devices', `Add a device with category "${category}".`);
      }
    }

    const playthrough = section('playthrough');
    if (playthrough) {
      repoPath(playthrough, 'playthrough', 'script', 'the script that plays through the app end to end');
      const saves = Array.isArray(playthrough.saves) ? playthrough.saves : [];
      for (const save of EMULATION_REQUIRED_SAVES) {
        if (!saves.includes(save)) {
          fail('playthrough-saves-missing', `playthrough.saves does not include "${save}".`, 'playthrough.saves', `Add "${save}" to playthrough.saves and make the script save them.`);
        }
      }
      const checks = Array.isArray(playthrough.checks) ? playthrough.checks : [];
      for (const check of EMULATION_REQUIRED_CHECKS) {
        if (!checks.includes(check)) {
          fail('playthrough-check-missing', `playthrough.checks does not include "${check}".`, 'playthrough.checks', `Add "${check}" to playthrough.checks and make the script run it.`);
        }
      }
    }
  }

  return failures;
};
