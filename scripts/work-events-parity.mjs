#!/usr/bin/env node
// work-events parity: the Claude-side work-events-lib and the Playbook pattern engine must give the SAME clusters and judge
// output on one shared fixture (packages/engine/test/fixtures/work-events-parity). One engine, two callers (PLAYBOOK_SPEC 4.2).
//
//   node scripts/work-events-parity.mjs [--claude-lib <path>] [--check | --write] [--json]
//
// The engine side is proved in CI by packages/engine/src/patterns/workEventsParity.test.ts (engine output == expected.json).
// This script proves the Claude side: it runs the lib's cluster() and judgeClass() on the same fixture, projects the result to
// the shared shape and compares it with expected.json (--check, default) or rewrites expected.json (--write).
// The lib is machine-local (default ~/.claude/scripts/work-events-lib.cjs or WORK_EVENTS_LIB); when it is absent (CI) the
// check reports SKIP and exits 0, so CI holds the engine to the last Claude-side golden and a local run catches lib drift.
// Exit: 0 pass or skip, 1 mismatch, 2 usage or load error.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './is-main-module.mjs';

const DAY_MS = 86_400_000;
const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_DIR = path.resolve(here, '..', 'packages', 'engine', 'test', 'fixtures', 'work-events-parity');

const round = (value) => Math.round(value * 10_000) / 10_000;

/** Claude judgeClass reason text -> the engine's reason code. */
export const reasonCode = (verdict, reason) => {
  const text = String(reason || '');
  if (verdict === 'pending') return 'window-open';
  if (/^no admission date/.test(text)) return 'no-admission-date';
  if (/^too few PRs in signal-covered days/.test(text)) return 'too-few-covered-prs';
  if (/^too few PRs to judge/.test(text)) return 'too-few-prs';
  if (/^no baseline occurrences/.test(text)) return 'no-baseline';
  if (verdict === 'renew') return 'dropped';
  if (/^rate per PR (up|down only)/.test(text)) return 'not-dropped';
  return `unmapped:${text}`;
};

const projectWindow = (w) => ({
  count: w.hits,
  prs: w.prs,
  rate: round(w.rate),
  signalHits: w.signalHits,
  coveredPrs: w.coveredPrs,
  coveredDays: w.coveredDays
});

/** The shared projection of the Claude lib's output for every case in cases.json. Pure given the lib and the fixture. */
export function claudeProjection(lib, fixture) {
  const { events, records, cases } = fixture;
  const clusters = cases.cluster.map((c) => ({
    id: c.id,
    patterns: lib.cluster(events, { now: Date.parse(c.now), days: c.days, repo: c.repo }).map((p) => ({
      key: p.key,
      count: p.n,
      rows: p.rows,
      sourceCount: p.srcN,
      sources: p.sources,
      repos: p.repos,
      firstDay: p.first,
      lastDay: p.last
    }))
  }));
  const judgements = [];
  for (const now of cases.judge.nows) {
    for (const a of cases.judge.admissions) {
      const j = lib.judgeClass({ key: a.key, repos: a.repos, admittedAt: a.admittedAt, events, records, now: Date.parse(now) });
      judgements.push({
        id: a.id,
        now,
        key: a.key,
        repos: a.repos,
        verdict: j.verdict,
        reason: reasonCode(j.verdict, j.reason),
        baseline: projectWindow(j.baseline),
        after: projectWindow(j.after),
        drop: j.change === null || j.change === undefined ? null : round(-j.change)
      });
    }
  }
  return { clusters, judgements };
}

export function readFixture(dir = FIXTURE_DIR) {
  const events = fs
    .readFileSync(path.join(dir, 'events.jsonl'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  const records = JSON.parse(fs.readFileSync(path.join(dir, 'pr-records.json'), 'utf8'));
  const cases = JSON.parse(fs.readFileSync(path.join(dir, 'cases.json'), 'utf8'));
  return { events, records, cases };
}

/** Differences between two projections as short lines (empty = identical). */
export function diffProjection(expected, actual, prefix = '') {
  const out = [];
  const walk = (a, b, at) => {
    if (out.length >= 40) return;
    if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) {
      out.push(`${at}: expected ${JSON.stringify(a)} got ${JSON.stringify(b)}`);
      return;
    }
    if (a && typeof a === 'object') {
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
      for (const k of keys) walk(a[k], b[k], `${at}.${k}`);
      return;
    }
    if (a !== b) out.push(`${at}: expected ${JSON.stringify(a)} got ${JSON.stringify(b)}`);
  };
  walk(expected, actual, prefix || '$');
  return out;
}

export function main(argv) {
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const write = argv.includes('--write');
  const json = argv.includes('--json');
  const libPath = path.resolve(flag('--claude-lib') || process.env.WORK_EVENTS_LIB || path.join(os.homedir(), '.claude', 'scripts', 'work-events-lib.cjs'));
  const dir = path.resolve(flag('--fixture') || FIXTURE_DIR);
  const say = (result, code) => {
    console.log(json ? JSON.stringify(result) : `work-events parity: ${result.status}${result.detail ? ` (${result.detail})` : ''}${result.diff?.length ? `\n  ${result.diff.join('\n  ')}` : ''}`);
    return code;
  };
  if (!fs.existsSync(libPath)) return say({ status: 'SKIP', detail: `Claude-side lib not found at ${libPath}; the engine side is still checked by workEventsParity.test.ts` }, write ? 2 : 0);
  let lib;
  try {
    lib = createRequire(import.meta.url)(libPath);
  } catch (error) {
    return say({ status: 'ERROR', detail: `cannot load ${libPath}: ${String(error?.message || error).slice(0, 160)}` }, 2);
  }
  const fixture = readFixture(dir);
  const libSources = [...(lib.OCCURRENCE_SOURCES || [])].sort();
  const sourceDiff = diffProjection(fixture.cases.judgeSources, libSources, 'cases.judgeSources');
  const actual = claudeProjection(lib, fixture);
  const expectedPath = path.join(dir, 'expected.json');
  if (write) {
    if (sourceDiff.length) return say({ status: 'FAIL', detail: 'cases.json judgeSources differ from the lib OCCURRENCE_SOURCES; update cases.json first', diff: sourceDiff }, 1);
    fs.writeFileSync(expectedPath, `${JSON.stringify(actual, null, 2)}\n`);
    return say({ status: 'WROTE', detail: path.relative(process.cwd(), expectedPath) }, 0);
  }
  const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
  const diff = [...sourceDiff, ...diffProjection(expected, actual)];
  return say({ status: diff.length ? 'FAIL' : 'PASS', detail: `${actual.clusters.length} cluster cases, ${actual.judgements.length} judgements vs ${path.basename(libPath)}`, diff }, diff.length ? 1 : 0);
}

if (isMainModule(import.meta.url)) process.exitCode = main(process.argv.slice(2));
