// One engine (PLAYBOOK_SPEC 4.2, build step 5): the engine must give the SAME clusters and judge output as the Claude-side
// work-events-lib on the shared fixture. expected.json is written by the Claude lib (`node scripts/work-events-parity.mjs
// --write`, machine-local); this test holds the engine to it in CI, and `node scripts/work-events-parity.mjs` holds the lib to it.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWorkPatternsReport, type JudgeWindow, type WorkEvent } from './workEvents.js';

type Records = { repos: Record<string, { prs: Record<string, { mergedAt: string }> }> };
type Cases = {
  judgeSources: string[];
  cluster: Array<{ id: string; now: string; days: number; repo?: string }>;
  judge: { nows: string[]; admissions: Array<{ id: string; key: string; repos: string[]; admittedAt: string }> };
};

const dir = path.resolve(__dirname, '../../test/fixtures/work-events-parity');
const read = (name: string): string => fs.readFileSync(path.join(dir, name), 'utf8');
const events = read('events.jsonl');
const records = JSON.parse(read('pr-records.json')) as Records;
const cases = JSON.parse(read('cases.json')) as Cases;
const expected = JSON.parse(read('expected.json')) as { clusters: unknown[]; judgements: unknown[] };

const row = (over: Partial<WorkEvent>): string => JSON.stringify({ schema: 'work-event.v1', detail: '', ...over });

/** The Claude side keeps merged PRs in playbook-pr-paths.json; the engine reads the same facts as pr-merged rows. */
const prMergedRows = Object.entries(records.repos).flatMap(([repo, { prs }]) =>
  Object.entries(prs).map(([n, pr]) => row({ ts: pr.mergedAt, repo, source: 'pr-records', kind: 'pr-merged', key: 'pr', ref: `${repo}#${n}` }))
);
/** Each admission as the change-admitted row the CLI judges (repo `global` = every repo). */
const admittedRows = cases.judge.admissions.map((a) =>
  row({ ts: a.admittedAt, repo: a.repos.includes('*') ? 'global' : a.repos[0], source: 'reminders', kind: 'change-admitted', key: a.key, ref: a.id })
);
const engineLog = [events.trimEnd(), ...prMergedRows, ...admittedRows].join('\n');

const projectWindow = (w: JudgeWindow) => ({ count: w.count, prs: w.prs, rate: w.rate, signalHits: w.signalHits, coveredPrs: w.coveredPrs, coveredDays: w.coveredDays });

describe('work events parity with the Claude-side lib (shared fixture)', () => {
  it('fixture admissions each target exactly one repo or every repo (the change-admitted row shape)', () => {
    for (const a of cases.judge.admissions) expect(a.repos.length === 1).toBe(true);
  });

  it('clusters: identical keys, rank, weighted counts, rows, sources, repos and first/last day', () => {
    const clusters = cases.cluster.map((c) => ({
      id: c.id,
      patterns: buildWorkPatternsReport(engineLog, { now: new Date(c.now), days: c.days, repo: c.repo ?? null }).patterns.map((p) => ({
        key: p.key,
        count: p.count,
        rows: p.rows,
        sourceCount: p.sourceCount,
        sources: p.sources,
        repos: p.repos,
        firstDay: p.firstSeen.slice(0, 10),
        lastDay: p.lastSeen.slice(0, 10)
      }))
    }));
    expect(clusters).toEqual(expected.clusters);
  });

  it('judge: identical verdict, reason, windows and drop for every admission at every now', () => {
    const judgements = cases.judge.nows.flatMap((now) => {
      const report = buildWorkPatternsReport(engineLog, { now: new Date(now), judge: true, judgeSources: cases.judgeSources });
      const byRef = new Map((report.judgements ?? []).map((j) => [j.ref, j]));
      return cases.judge.admissions.map((a) => {
        const j = byRef.get(a.id);
        if (!j) throw new Error(`no judgement for ${a.id}`);
        return { id: a.id, now, key: j.key, repos: j.repos, verdict: j.verdict, reason: j.reason, baseline: projectWindow(j.baseline), after: projectWindow(j.after), drop: j.drop };
      });
    });
    expect(judgements).toEqual(expected.judgements);
  });

  it('the fixture exercises every reason and both verdicts, so parity is not vacuous', () => {
    const reasons = new Set((expected.judgements as Array<{ reason: string }>).map((j) => j.reason));
    expect([...reasons].sort()).toEqual(['dropped', 'no-baseline', 'not-dropped', 'too-few-covered-prs', 'too-few-prs', 'window-open']);
    const keys = (expected.clusters as Array<{ patterns: Array<{ key: string; count: number; rows: number }> }>).flatMap((c) => c.patterns);
    expect(keys.some((p) => p.count > p.rows)).toBe(true); // weights (n) are summed
    // bookkeeping never clusters (loop: keys, ci-checked, review-verdict, emulation-run, review-finding verdict rows ref :0)
    expect(keys.some((p) => /^(loop:|ci-checked|review-verdict$|emulation-run$)/.test(p.key))).toBe(false);
    // the fixture carries those rows, a review-finding verdict row on a judged class and a pr-opened row (an occurrence in both)
    const rows = events.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as WorkEvent);
    for (const kind of ['pr-merged', 'review-verdict', 'emulation-run', 'pr-opened', 'ci-checked', 'baseline', 'loop-result']) {
      expect(rows.some((r) => r.kind === kind)).toBe(true);
    }
    expect(rows.some((r) => r.source === 'review-finding' && r.kind !== 'review-verdict' && r.ref.endsWith(':0'))).toBe(true);
    expect(keys.some((p) => p.key === 'pr')).toBe(true);
  });
});
