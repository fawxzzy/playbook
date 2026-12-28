import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../../lib/cliContract.js';
import { runPatterns } from '../patterns.js';

const FIXTURE = path.resolve(__dirname, '../../../../engine/test/fixtures/work-events/loop.jsonl');

const tempRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-work-events-'));

const runJson = async (cwd: string, args: string[]) => {
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    const exitCode = await runPatterns(cwd, args, { format: 'json', quiet: false });
    return { exitCode, payload: JSON.parse(String(logSpy.mock.calls.at(-1)?.[0])) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any -- test reads arbitrary JSON fields
  } finally {
    logSpy.mockRestore();
  }
};

afterEach(() => vi.restoreAllMocks());

describe('playbook patterns (work events)', () => {
  it('reads the default .playbook/work-events.jsonl and judges admitted changes', async () => {
    const repo = tempRepo();
    fs.mkdirSync(path.join(repo, '.playbook'));
    fs.copyFileSync(FIXTURE, path.join(repo, '.playbook', 'work-events.jsonl'));
    const { exitCode, payload } = await runJson(repo, ['--judge', '--days', '60', '--json']);
    expect(exitCode).toBe(ExitCode.Success);
    expect(payload).toMatchObject({ mode: 'work-events', eventsFile: { path: '.playbook/work-events.jsonl', found: true }, nowSource: 'latest-event' });
    expect(payload.patterns.map((p: { key: string }) => p.key)).toEqual(['missing-playbook-note', 'stale-generated-export', 'source-pin-test']);
    expect(payload.judgements.map((j: { verdict: string }) => j.verdict)).toEqual(['renew', 'expire', 'pending']);
  });

  it('accepts a Windows-style --events path, --repo, --now and --limit', async () => {
    const repo = tempRepo();
    fs.mkdirSync(path.join(repo, 'logs', 'sub'), { recursive: true });
    fs.copyFileSync(FIXTURE, path.join(repo, 'logs', 'sub', 'events.jsonl'));
    const rel = process.platform === 'win32' ? 'logs\\sub\\events.jsonl' : 'logs/sub/events.jsonl';
    const { payload } = await runJson(repo, ['--events', rel, '--repo', 'mazer', '--now', '2026-12-20T00:00:00Z', '--days', '60', '--limit', '1', '--json']);
    expect(payload.eventsFile).toEqual({ path: 'logs/sub/events.jsonl', found: true });
    expect(payload).toMatchObject({ repo: 'mazer', nowSource: 'option', now: '2026-12-20T00:00:00.000Z' });
    expect(payload.patterns).toHaveLength(1);
    expect(payload.patterns[0].key).toBe('missing-playbook-note');
  });

  it('routes --judge-sources (a value option, never the subcommand) and counts only the named sources as hits', async () => {
    const repo = tempRepo();
    fs.mkdirSync(path.join(repo, '.playbook'));
    fs.copyFileSync(FIXTURE, path.join(repo, '.playbook', 'work-events.jsonl'));
    const all = await runJson(repo, ['--judge', '--days', '60', '--json']);
    const none = await runJson(repo, ['--judge-sources', 'no-such-source', '--judge', '--days', '60', '--json']);
    expect(none.exitCode).toBe(ExitCode.Success);
    expect(none.payload).toMatchObject({ mode: 'work-events' });
    expect(none.payload.patterns).toEqual(all.payload.patterns);
    expect(none.payload.judgements.map((j: { baseline: { count: number }; after: { count: number } }) => j.baseline.count + j.after.count)).toEqual([0, 0, 0]);
    expect(all.payload.judgements.some((j: { baseline: { count: number } }) => j.baseline.count > 0)).toBe(true);
  });

  it('reports a missing log as an empty, successful result', async () => {
    const { exitCode, payload } = await runJson(tempRepo(), ['--json']);
    expect(exitCode).toBe(ExitCode.Success);
    expect(payload).toMatchObject({ eventsFile: { found: false }, patterns: [], events: { valid: 0 } });
  });

  it('rejects bad option values', async () => {
    const repo = tempRepo();
    expect(await runJson(repo, ['--days', '0', '--json'])).toMatchObject({ exitCode: ExitCode.Failure, payload: { error: expect.stringContaining('--days') } });
    expect(await runJson(repo, ['--now', 'soon', '--json'])).toMatchObject({ exitCode: ExitCode.Failure, payload: { error: expect.stringContaining('--now') } });
    expect(await runJson(repo, ['--events', '--json'])).toMatchObject({ exitCode: ExitCode.Failure, payload: { error: expect.stringContaining('--events') } });
  });

  it('prints a readable text report', async () => {
    const repo = tempRepo();
    fs.mkdirSync(path.join(repo, '.playbook'));
    fs.copyFileSync(FIXTURE, path.join(repo, '.playbook', 'work-events.jsonl'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const exitCode = await runPatterns(repo, ['--judge', '--days', '60'], { format: 'text', quiet: false });
    const text = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(exitCode).toBe(ExitCode.Success);
    expect(text).toContain('1. missing-playbook-note  n=7  sources=2');
    expect(text).toContain('Judge missing-playbook-note (admitted 2026-12-01, reminder:note-template): RENEW (dropped)');
  });
});
