import fs from 'node:fs';
import path from 'node:path';
import { buildWorkPatternsReport, type WorkPatternsReport } from '@zachariahredfield/playbook-engine';
import { emitJsonOutput } from '../../lib/jsonArtifact.js';
import { ExitCode } from '../../lib/cliContract.js';

type PatternsOptions = {
  format: 'text' | 'json';
  quiet: boolean;
  outFile?: string;
};

export const DEFAULT_WORK_EVENTS_PATH = '.playbook/work-events.jsonl';
const DEFAULT_LIMIT = 10;

const readOptionValue = (args: string[], flag: string): string | undefined => {
  const index = args.indexOf(flag);
  const value = index >= 0 ? args[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
};

type ParsedArgs = { eventsPath: string; days?: number; repo?: string; now?: Date; limit: number; judge: boolean; judgeSources: string[] | null } | { error: string };

const parseArgs = (commandArgs: string[]): ParsedArgs => {
  const days = readOptionValue(commandArgs, '--days');
  const limit = readOptionValue(commandArgs, '--limit');
  const now = readOptionValue(commandArgs, '--now');
  if (commandArgs.includes('--events') && !readOptionValue(commandArgs, '--events')) return { error: '--events needs a path' };
  if (days !== undefined && !/^[1-9]\d*$/.test(days)) return { error: `--days must be a positive whole number (got ${days})` };
  if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) return { error: `--limit must be a positive whole number (got ${limit})` };
  if (now !== undefined && Number.isNaN(Date.parse(now))) return { error: `--now must be an ISO date or date-time (got ${now})` };
  if (commandArgs.includes('--judge-sources') && !readOptionValue(commandArgs, '--judge-sources')) return { error: '--judge-sources needs a comma-separated list of sources' };
  const judgeSources = readOptionValue(commandArgs, '--judge-sources');
  return {
    eventsPath: readOptionValue(commandArgs, '--events') ?? DEFAULT_WORK_EVENTS_PATH,
    days: days === undefined ? undefined : Number(days),
    repo: readOptionValue(commandArgs, '--repo'),
    now: now === undefined ? undefined : new Date(now),
    limit: limit === undefined ? DEFAULT_LIMIT : Number(limit),
    judge: commandArgs.includes('--judge'),
    judgeSources: judgeSources === undefined ? null : judgeSources.split(',').map((s) => s.trim()).filter(Boolean)
  };
};

const fmt = (value: number | null): string => (value === null ? '-' : value.toFixed(2));

const printText = (report: WorkPatternsReport & { eventsFile: { path: string; found: boolean } }): void => {
  const e = report.events;
  console.log(`Work events: ${report.eventsFile.path}${report.eventsFile.found ? '' : ' (not found)'}`);
  console.log(`  ${e.valid} valid, ${e.invalid} skipped, ${e.inWindow} in window ${report.window.from.slice(0, 10)}..${report.window.to.slice(0, 10)} (${report.window.days}d, now from ${report.nowSource})${report.repo ? `, repo ${report.repo}` : ''}; ${report.prs} PRs`);
  if (report.patterns.length === 0) {
    console.log('No recurring patterns in the window.');
  } else {
    console.log('Top patterns (rank: distinct sources, then count):');
    report.patterns.forEach((p, i) => {
      console.log(`  ${i + 1}. ${p.key}  n=${p.count}  sources=${p.sourceCount} (${p.sources.join(', ')})  repos=${p.repos.join(', ')}  per-PR=${fmt(p.perPr)}  ${p.firstSeen.slice(0, 10)}..${p.lastSeen.slice(0, 10)}`);
      if (p.examples.length) console.log(`     e.g. ${p.examples.join(' | ')}`);
    });
  }
  if (report.judgements) {
    if (report.judgements.length === 0) console.log('No change-admitted events to judge.');
    for (const j of report.judgements) {
      console.log(`Judge ${j.key} (admitted ${j.admittedAt.slice(0, 10)}${j.ref ? `, ${j.ref}` : ''}): ${j.verdict.toUpperCase()} (${j.reason}); per merged PR, baseline ${j.baseline.rate} (${j.baseline.count}/${j.baseline.prs}) -> after ${j.after.rate} (${j.after.count}/${j.after.prs}), drop ${j.drop === null ? '-' : `${Math.round(j.drop * 100)}%`}`);
    }
  }
};

/** `playbook patterns` with no subcommand: read-only pattern report over a work-event.v1 log. */
export const runPatternsWorkEvents = (cwd: string, commandArgs: string[], options: PatternsOptions): number => {
  if (options.outFile && options.format !== 'json') {
    console.error('playbook patterns: --out writes the JSON result; add --json.');
    return ExitCode.Failure;
  }
  const parsed = parseArgs(commandArgs);
  if ('error' in parsed) {
    const message = `playbook patterns: ${parsed.error}`;
    if (options.format === 'json') emitJsonOutput({ cwd, command: 'patterns', payload: { schemaVersion: '1.0', command: 'patterns', mode: 'work-events', error: message }, outFile: options.outFile });
    else console.error(message);
    return ExitCode.Failure;
  }
  const absolute = path.resolve(cwd, parsed.eventsPath);
  const found = fs.existsSync(absolute) && fs.statSync(absolute).isFile();
  const text = found ? fs.readFileSync(absolute, 'utf8') : '';
  const report = buildWorkPatternsReport(text, { now: parsed.now, days: parsed.days, repo: parsed.repo, judge: parsed.judge, judgeSources: parsed.judgeSources, limit: parsed.limit });
  // The path as given (separators normalised), never machine-specific absolute output for the default.
  const payload = { ...report, eventsFile: { path: parsed.eventsPath.replace(/\\/g, '/'), found } };
  if (options.format === 'json') {
    emitJsonOutput({ cwd, command: 'patterns', payload, outFile: options.outFile });
  } else if (!options.quiet) {
    printText(payload);
  }
  return ExitCode.Success;
};
