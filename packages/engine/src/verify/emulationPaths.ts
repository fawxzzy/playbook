import fs from 'node:fs';
import path from 'node:path';

export type JsonObject = Record<string, unknown>;

export const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** Lexical check: relative, no `..` segment, no drive letter, no UNC or rooted path, no NUL. */
export const isRepoRelative = (value: string): boolean => {
  if (value.includes('\0')) return false;
  if (path.isAbsolute(value) || path.win32.isAbsolute(value) || path.posix.isAbsolute(value)) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  return !value.split(/[\\/]+/).includes('..');
};

const isInside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

export type ResolvedRepoPath = { ok: true; absolute: string } | { ok: false; code: 'path-outside-repo' | 'path-missing' };

/** Resolves a repo-relative path; rejects traversal, absolute paths and symlinks that leave the repo. */
export const resolveInsideRepo = (repoRoot: string, relative: string): ResolvedRepoPath => {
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
