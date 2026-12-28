import { isNonEmptyString, isObject } from './emulationPaths.js';

/** Contract id carried in the `schema` field of every receipt. Schema file: packages/contracts/src/emulation-receipt.schema.json. */
export const EMULATION_RECEIPT_SCHEMA = 'emulation-receipt.v1';

/** Default repo-relative location of the receipt (a CI artifact path; commit it only if you scope `uiPaths`). */
export const DEFAULT_EMULATION_RECEIPT_PATH = '.playbook/emulation-receipt.json';

export type EmulationReceiptDevice = {
  name: string;
  /** One of the manifest categories (iphone-small, iphone-large, ipad, android, desktop, safari-webkit, standalone, ...). */
  category: string;
  /** Browser engine that actually ran (chromium, webkit, firefox). A safari-webkit device must report webkit. */
  engine: string;
  passed: boolean;
};

export type EmulationReceiptScreenshot = {
  /** Repo-relative path, forward slashes. */
  path: string;
  /** Lowercase hex SHA-256 of the file bytes. */
  sha256: string;
};

export type EmulationReceiptCls = {
  value: number;
  budget: number;
  passed: boolean;
};

export type EmulationReceiptV1 = {
  schema: typeof EMULATION_RECEIPT_SCHEMA;
  /** Full 40-hex git commit the playthrough ran against. */
  appSha: string;
  /** ISO-8601 timestamp. */
  createdAt: string;
  /** Repo-relative path of the emulation harness manifest this run was driven from. */
  manifest: string;
  devices: EmulationReceiptDevice[];
  scenarios: string[];
  screenshots: EmulationReceiptScreenshot[];
  cls: EmulationReceiptCls;
  consoleErrors: number;
  /** Exit status of the playthrough (0 = green). */
  exitStatus: number;
};

export type EmulationReceiptIssue = { field: string; message: string };

const SHA1_HEX = /^[0-9a-f]{40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

const isFiniteNonNegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * Structural validation of an `emulation-receipt.v1` document. Dependency-free on purpose (no schema library):
 * it returns every shape problem by field so a caller can print them all at once. It judges the SHAPE only;
 * whether the numbers are acceptable (CLS under budget, zero console errors, fresh sha) is the rule's job.
 */
export const parseEmulationReceipt = (value: unknown): { receipt?: EmulationReceiptV1; issues: EmulationReceiptIssue[] } => {
  const issues: EmulationReceiptIssue[] = [];
  const bad = (field: string, message: string): void => {
    issues.push({ field, message });
  };

  if (!isObject(value)) return { issues: [{ field: '', message: 'The receipt must be a JSON object.' }] };

  if (value.schema !== EMULATION_RECEIPT_SCHEMA) bad('schema', `"schema" must be "${EMULATION_RECEIPT_SCHEMA}".`);
  if (typeof value.appSha !== 'string' || !SHA1_HEX.test(value.appSha)) bad('appSha', '"appSha" must be a full 40-character lowercase hex commit sha.');
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) bad('createdAt', '"createdAt" must be an ISO-8601 timestamp.');
  if (!isNonEmptyString(value.manifest)) bad('manifest', '"manifest" must be the repo-relative manifest path.');

  if (!Array.isArray(value.devices) || value.devices.length === 0) {
    bad('devices', '"devices" must be a non-empty array of { name, category, engine, passed }.');
  } else {
    value.devices.forEach((device: unknown, index: number) => {
      const field = `devices[${index}]`;
      if (!isObject(device)) return bad(field, `${field} must be an object.`);
      for (const key of ['name', 'category', 'engine'] as const) {
        if (!isNonEmptyString(device[key])) bad(`${field}.${key}`, `${field}.${key} must be a non-empty string.`);
      }
      if (typeof device.passed !== 'boolean') bad(`${field}.passed`, `${field}.passed must be a boolean.`);
    });
  }

  if (!Array.isArray(value.scenarios) || value.scenarios.length === 0 || !value.scenarios.every(isNonEmptyString)) {
    bad('scenarios', '"scenarios" must be a non-empty array of scenario names.');
  }

  if (!Array.isArray(value.screenshots) || value.screenshots.length === 0) {
    bad('screenshots', '"screenshots" must be a non-empty array of { path, sha256 }.');
  } else {
    value.screenshots.forEach((shot: unknown, index: number) => {
      const field = `screenshots[${index}]`;
      if (!isObject(shot)) return bad(field, `${field} must be an object.`);
      if (!isNonEmptyString(shot.path)) bad(`${field}.path`, `${field}.path must be a repo-relative path.`);
      if (typeof shot.sha256 !== 'string' || !SHA256_HEX.test(shot.sha256)) bad(`${field}.sha256`, `${field}.sha256 must be 64 lowercase hex characters.`);
    });
  }

  if (!isObject(value.cls)) {
    bad('cls', '"cls" must be { value, budget, passed }.');
  } else {
    if (!isFiniteNonNegative(value.cls.value)) bad('cls.value', '"cls.value" must be a finite number >= 0.');
    if (!isFiniteNonNegative(value.cls.budget)) bad('cls.budget', '"cls.budget" must be a finite number >= 0.');
    if (typeof value.cls.passed !== 'boolean') bad('cls.passed', '"cls.passed" must be a boolean.');
  }

  if (typeof value.consoleErrors !== 'number' || !Number.isInteger(value.consoleErrors) || value.consoleErrors < 0) {
    bad('consoleErrors', '"consoleErrors" must be an integer >= 0.');
  }
  if (typeof value.exitStatus !== 'number' || !Number.isInteger(value.exitStatus)) bad('exitStatus', '"exitStatus" must be an integer.');

  if (issues.length > 0) return { issues };
  return { receipt: value as unknown as EmulationReceiptV1, issues };
};
