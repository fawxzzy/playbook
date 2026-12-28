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
    // Meta kinds (change-admitted, loop-result, pr-merged, pr-opened) are never a pattern.
    expect(report.patterns.flatMap((p) => p.kinds).filter((k) => ['change-admitted', 'loop-result', 'pr-merged'].includes(k))).toEqual([]);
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
    expect(j).toMatchObject({ verdict: 'renew', reason: 'dropped', basis: 'per-pr', drop: 0.8333 });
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

  it('a drop just under 30% expires and exactly 30% renews (per-day basis without PR refs)', () => {
    const mk = (n: number, startMs: number, spanDays: number): WorkEvent[] =>
      Array.from({ length: n }, (_, i) => event({ key: 'k', ts: new Date(startMs + Math.floor((i * spanDays * 86_400_000) / n)).toISOString() }));
    const admitted = Date.parse('2026-12-01T00:00:00.000Z');
    const base = mk(30, admitted - 30 * 86_400_000, 30); // 1.0/day
    const under = judgeLoop([...base, ...mk(10, admitted, 14)], { key: 'k', admittedAt: '2026-12-01' }, NOW); // 10/14 = 0.714/day, drop 28.6%
    expect(under).toMatchObject({ basis: 'per-day', verdict: 'expire', reason: 'not-dropped', drop: 0.2857 });
    const withPr = (list: WorkEvent[], offset: number): WorkEvent[] => list.map((e, i) => ({ ...e, ref: `mazer#${offset + i}` }));
    // 10 events on 10 PRs (1.0/PR) vs 7 on 10 PRs (0.7/PR): exactly 30% => renew.
    const tenAfter = [...withPr(mk(7, admitted, 14), 100), ...withPr(mk(3, admitted, 14), 200).map((e) => ({ ...e, kind: 'pr-merged', key: 'pr' }))];
    const exact = judgeLoop([...withPr(mk(10, admitted - 30 * 86_400_000, 30), 0), ...tenAfter], { key: 'k', admittedAt: '2026-12-01' }, NOW);
    expect(exact).toMatchObject({ basis: 'per-pr', verdict: 'renew', drop: 0.3 });
    expect(exact.after).toMatchObject({ count: 7, prs: 10 });
  });

  it('judges every change-admitted event, oldest first, deterministically from now', () => {
    const verdicts = judgeAdmittedChanges(events, NOW).map((j) => `${j.key}:${j.verdict}`);
    expect(verdicts).toEqual(['missing-playbook-note:renew', 'stale-generated-export:expire', 'source-pin-test:pending']);
    const later = judgeAdmittedChanges(events, new Date('2027-01-05T00:00:00.000Z')).map((j) => j.verdict);
    expect(later).toEqual(['renew', 'expire', 'expire']);
  });
});
