import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildWorkPatternsReport,
  judgeAdmittedChanges,
  judgeLoop,
  parseWorkEvents,
  prIdOf,
  topPatternsForBrief,
  validateWorkEvent,
  type WorkEvent
} from './workEvents.js';

const fixture = (name: string): string => fs.readFileSync(path.resolve(__dirname, '../../test/fixtures/work-events', name), 'utf8');
const NOW = new Date('2026-12-20T00:00:00.000Z');

const event = (over: Partial<WorkEvent>): WorkEvent => ({
  schema: 'work-event.v1',
  ts: '2026-12-01T00:00:00.000Z',
  repo: 'mazer',
  source: 'pr-gate',
  kind: 'verify-fail',
  key: 'missing-playbook-note',
  detail: '',
  ref: '',
  ...over
});

describe('work events: parse', () => {
  it('skips and counts malformed lines without throwing (bad JSON, wrong schema, missing fields, bad ts)', () => {
    const good = JSON.stringify(event({ ref: 'mazer#1' }));
    const text = [
      '\uFEFF' + good,
      '{not json',
      JSON.stringify({ ...event({}), schema: 'work-event.v0' }),
      JSON.stringify({ ...event({}), key: '' }),
      JSON.stringify({ ...event({}), ts: 'yesterday' }),
      JSON.stringify({ ...event({}), detail: 5 }),
      '[]',
      'null',
      '',
      '   ',
      JSON.stringify({ ...event({ ref: 'mazer#2' }), extra: 'ignored' })
    ].join('\r\n');
    const parsed = parseWorkEvents(text);
    expect(parsed.lines).toBe(9);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.invalid).toBe(7);
    expect(parsed.invalidLines).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(parsed.events[1]).not.toHaveProperty('extra');
  });

  it('accepts a date-only ts and rejects non-objects', () => {
    expect(validateWorkEvent(event({ ts: '2026-12-01' }))?.ts).toBe('2026-12-01');
    expect(validateWorkEvent('x')).toBeNull();
  });

  it('reads PR ids from refs, including Windows-style paths that are not PRs', () => {
    expect(prIdOf(event({ ref: 'mazer#812' }))).toBe('mazer#812');
    expect(prIdOf(event({ ref: 'fawxzzy/Web#5 (missing note)' }))).toBe('web#5');
    expect(prIdOf(event({ ref: '#7', repo: 'Fitness' }))).toBe('fitness#7');
    expect(prIdOf(event({ ref: 'https://github.com/fawxzzy/mazer/pull/9' }))).toBe('mazer#9');
    expect(prIdOf(event({ ref: 'C:\\ATLAS\\tmp\\worktrees\\mazer-x\\gate.log' }))).toBeNull();
    expect(prIdOf(event({ ref: 'closeouts\\2026-12-01\\lessons.md' }))).toBeNull();
  });
});

describe('work events: empty log', () => {
  it('returns a stable empty report', () => {
    const report = buildWorkPatternsReport('', { judge: true });
    expect(report).toMatchObject({ mode: 'work-events', nowSource: 'empty-log', prs: 0, patterns: [], judgements: [] });
    expect(report.events).toEqual({ lines: 0, valid: 0, invalid: 0, invalidLines: [], inWindow: 0 });
  });
});

describe('work events: cluster', () => {
  it('ranks by distinct sources, then count, then key, with first/last seen and example refs', () => {
    const report = buildWorkPatternsReport(fixture('loop.jsonl'), { now: NOW, days: 60 });
    expect(report.patterns.map((p) => p.key)).toEqual(['missing-playbook-note', 'stale-generated-export', 'source-pin-test']);
    const note = report.patterns[0];
    expect(note).toMatchObject({ count: 7, sourceCount: 2, sources: ['ci', 'pr-gate'], repos: ['mazer'], kinds: ['verify-fail'] });
    expect(note.firstSeen).toBe('2026-11-03T00:00:00.000Z');
    expect(note.lastSeen).toBe('2026-12-01T01:00:00.000Z');
    expect(note.examples).toEqual(['mazer#1', 'mazer#11', 'mazer#2']);
    expect(report.prs).toBe(22);
    expect(note.perPr).toBe(0.3182);
    // Meta kinds (change-admitted, loop-result, pr-merged) are never a pattern.
    expect(report.patterns.flatMap((p) => p.kinds).filter((k) => ['change-admitted', 'loop-result', 'pr-merged'].includes(k))).toEqual([]);
  });

  it('bookkeeping matches the Claude lib isInfo: kinds, review verdict rows (ref :0) and loop: keys never cluster; pr-opened does', () => {
    const rows = [
      ...['change-admitted', 'loop-result', 'pr-merged', 'review-verdict', 'emulation-run', 'ci-checked', 'baseline'].map((kind, i) =>
        event({ kind, key: `k-${kind}`, ref: `mazer#${i}` })
      ),
      event({ source: 'review-finding', kind: 'pass', key: 'old-verdict', ref: 'mazer#9@abc:0' }),
      event({ source: 'review-finding', kind: 'hold', key: 'finding-ten', ref: 'mazer#9@abc:10' }),
      event({ source: 'pr-gate', kind: 'block', key: 'gate-ref-zero', ref: 'pr-gate:x:0' }),
      event({ kind: 'verify-fail', key: 'loop:own-row' }),
      event({ source: 'github', kind: 'pr-opened', key: 'pr', ref: 'mazer#10' })
    ];
    const report = buildWorkPatternsReport(rows.map((r) => JSON.stringify(r)).join('\n'), { now: NOW, days: 60 });
    expect(report.patterns.map((p) => p.key).sort()).toEqual(['finding-ten', 'gate-ref-zero', 'pr']);
  });

  it('filters by repo (case-insensitive) and by window; now defaults to the latest event', () => {
    const web = buildWorkPatternsReport(fixture('loop.jsonl'), { repo: 'WEB' });
    expect(web.nowSource).toBe('latest-event');
    expect(web.now).toBe('2026-12-20T00:00:00.000Z');
    expect(web.patterns.map((p) => p.key)).toEqual(['source-pin-test']);
    const week = buildWorkPatternsReport(fixture('loop.jsonl'), { now: NOW, days: 7 });
    expect(week.patterns.map((p) => p.key)).toEqual(['source-pin-test']);
  });

  it('is deterministic for the same input', () => {
    const a = buildWorkPatternsReport(fixture('loop.jsonl'), { judge: true });
    const b = buildWorkPatternsReport(fixture('loop.jsonl').replace(/\n/g, '\r\n'), { judge: true });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('summarises at most N patterns for an agent brief', () => {
    const lines = topPatternsForBrief(buildWorkPatternsReport(fixture('loop.jsonl'), { now: NOW, days: 60 }));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('missing-playbook-note: 7 events from 2 source(s) in mazer, last 2026-12-01; e.g. mazer#1');
  });
});

describe('work events: judgeLoop', () => {
  const events = parseWorkEvents(fixture('loop.jsonl')).events;

  it('renews a change whose class rate per PR dropped by at least 30% over the next 14 days', () => {
    const j = judgeLoop(events, { key: 'missing-playbook-note', admittedAt: '2026-12-01T00:00:00.000Z' }, NOW);
    expect(j).toMatchObject({ verdict: 'renew', reason: 'dropped', repos: ['*'], drop: 0.8333 });
    expect(j.baseline).toMatchObject({ count: 6, prs: 10, rate: 0.6 });
    expect(j.after).toMatchObject({ count: 1, prs: 10, rate: 0.1 });
  });

  it('expires a change whose class did not drop', () => {
    const j = judgeLoop(events, { key: 'stale-generated-export', admittedAt: '2026-12-01T00:00:00.000Z' }, NOW);
    expect(j).toMatchObject({ verdict: 'expire', reason: 'not-dropped', drop: 0 });
    expect(j.baseline.rate).toBe(0.4);
    expect(j.after.rate).toBe(0.4);
  });

  it('stays pending while the 14-day window is open, and expires with no baseline', () => {
    expect(judgeLoop(events, { key: 'source-pin-test', admittedAt: '2026-12-15T00:00:00.000Z' }, NOW)).toMatchObject({ verdict: 'pending', reason: 'window-open' });
    expect(judgeLoop(events, { key: 'never-seen', admittedAt: '2026-12-01T00:00:00.000Z' }, NOW)).toMatchObject({ verdict: 'expire', reason: 'no-baseline', drop: null });
  });

  it('a drop just under 30% expires and exactly 30% renews; the denominator is pr-merged rows only', () => {
    const mk = (n: number, startMs: number, spanDays: number, over: Partial<WorkEvent> = {}): WorkEvent[] =>
      Array.from({ length: n }, (_, i) => event({ key: 'k', ts: new Date(startMs + Math.floor((i * spanDays * 86_400_000) / n)).toISOString(), ...over }));
    const merged = (n: number, startMs: number, spanDays: number, offset: number): WorkEvent[] =>
      mk(n, startMs, spanDays, { kind: 'pr-merged', key: 'pr' }).map((e, i) => ({ ...e, ref: `mazer#${offset + i}` }));
    const admitted = Date.parse('2026-12-01T00:00:00.000Z');
    const baseFrom = admitted - 30 * 86_400_000;
    const prs = [...merged(10, baseFrom, 30, 0), ...merged(10, admitted, 14, 100)];
    // 10 hits on 10 merged PRs (1.0/PR) vs 7 on 10 (0.7/PR): exactly 30% => renew; 8 on 10 (0.8/PR) => expire.
    const exact = judgeLoop([...mk(10, baseFrom, 30), ...mk(7, admitted, 14), ...prs], { key: 'k', admittedAt: '2026-12-01' }, NOW);
    expect(exact).toMatchObject({ verdict: 'renew', reason: 'dropped', drop: 0.3 });
    expect(exact.after).toMatchObject({ count: 7, prs: 10 });
    const under = judgeLoop([...mk(10, baseFrom, 30), ...mk(8, admitted, 14), ...prs], { key: 'k', admittedAt: '2026-12-01' }, NOW);
    expect(under).toMatchObject({ verdict: 'expire', reason: 'not-dropped', drop: 0.2 });
    // PR refs on failure rows are not merged PRs: without pr-merged rows the judge refuses (too few PRs), never guesses per day.
    const refsOnly = judgeLoop([...mk(10, baseFrom, 30), ...mk(7, admitted, 14)].map((e, i) => ({ ...e, ref: `mazer#${i}` })), { key: 'k', admittedAt: '2026-12-01' }, NOW);
    expect(refsOnly).toMatchObject({ verdict: 'expire', reason: 'too-few-prs' });
  });

  it('weights rows by n, drops overlapping readings, and filters hit sources when asked', () => {
    const admitted = Date.parse('2026-12-01T00:00:00.000Z');
    const prs = Array.from({ length: 40 }, (_, i) => event({ kind: 'pr-merged', key: 'pr', ts: new Date(admitted - 30 * 86_400_000 + i * 86_400_000).toISOString(), ref: `mazer#${i}` }));
    const reading = (ts: string, n: number): WorkEvent => event({ ts, source: 'session-signal', kind: 'sleep', key: 'sleep-polling', detail: `${n} in 7d (mazer)`, ref: `signals:${ts}:mazer`, n });
    // Nov 20 overlaps Nov 25 (5 days apart): dropped, so the baseline holds 6 + 5 + 4, never 6 + 5 + 9 + 4
    const log = [...prs, reading('2026-11-11T08:00:00.000Z', 6), reading('2026-11-18T08:00:00.000Z', 5), reading('2026-11-20T08:00:00.000Z', 9), reading('2026-11-25T08:00:00.000Z', 4)];
    const j = judgeLoop(log, { key: 'sleep-polling', admittedAt: '2026-12-01' }, NOW);
    expect(j.baseline).toMatchObject({ count: 15, signalHits: 15 });
    expect(judgeLoop(log, { key: 'sleep-polling', admittedAt: '2026-12-01' }, NOW, { sources: ['pr-gate'] }).baseline.count).toBe(0);
    const report = buildWorkPatternsReport(log.map((e) => JSON.stringify(e)).join('\n'), { now: new Date('2026-11-26T00:00:00.000Z'), days: 30 });
    expect(report.patterns[0]).toMatchObject({ key: 'sleep-polling', count: 15, rows: 3 });
  });

  it('judges every change-admitted event, oldest first, deterministically from now', () => {
    const verdicts = judgeAdmittedChanges(events, NOW).map((j) => `${j.key}:${j.verdict}`);
    expect(verdicts).toEqual(['missing-playbook-note:renew', 'stale-generated-export:expire', 'source-pin-test:pending']);
    const later = judgeAdmittedChanges(events, new Date('2027-01-05T00:00:00.000Z')).map((j) => j.verdict);
    expect(later).toEqual(['renew', 'expire', 'expire']);
  });
});
