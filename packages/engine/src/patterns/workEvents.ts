// Pattern engine over work events (work-event.v1). Pure: no file, clock or git access.
// Data in (one JSON event per line) -> recurring classes ranked -> measured loop (judgeLoop).
// Contract: packages/contracts/src/work-event.schema.json; docs: docs/PATTERN_ENGINE.md.

export const WORK_EVENT_SCHEMA = 'work-event.v1' as const;

/**
 * Event kinds that describe the loop or the PR flow, not a recurrence: never clustered.
 * pr-opened / pr-merged only feed the per-PR denominator (any event's PR ref counts toward it).
 */
export const WORK_EVENT_META_KINDS = ['change-admitted', 'loop-result', 'pr-opened', 'pr-merged'] as const;

export const JUDGE_BASELINE_DAYS = 30;
export const JUDGE_AFTER_DAYS = 14;
export const JUDGE_MIN_DROP = 0.3;

const DAY_MS = 86_400_000;
const MAX_EXAMPLES = 3;
const MAX_INVALID_LINES_REPORTED = 20;

export type WorkEvent = {
  schema: typeof WORK_EVENT_SCHEMA;
  ts: string;
  repo: string;
  source: string;
  kind: string;
  key: string;
  detail: string;
  ref: string;
};

export type ParsedWorkEvents = {
  events: WorkEvent[];
  /** Non-blank lines read. */
  lines: number;
  /** Lines skipped because they were not JSON or not a valid work-event.v1. */
  invalid: number;
  /** 1-based line numbers of the first skipped lines. */
  invalidLines: number[];
};

export type WorkPattern = {
  key: string;
  count: number;
  sourceCount: number;
  sources: string[];
  repos: string[];
  kinds: string[];
  firstSeen: string;
  lastSeen: string;
  examples: string[];
  perPr: number | null;
  perDay: number;
};

export type WorkWindow = { from: string; to: string; days: number };

export type JudgeWindow = { from: string; to: string; count: number; prs: number; rate: number };

export type LoopJudgement = {
  key: string;
  admittedAt: string;
  ref: string;
  verdict: 'renew' | 'expire' | 'pending';
  reason: 'dropped' | 'not-dropped' | 'no-baseline' | 'window-open';
  basis: 'per-pr' | 'per-day';
  baseline: JudgeWindow;
  after: JudgeWindow;
  /** Fractional drop of the rate, baseline to after (0.5 = halved); null without a baseline. */
  drop: number | null;
};

export type WorkPatternsReport = {
  schemaVersion: '1.0';
  command: 'patterns';
  mode: 'work-events';
  now: string;
  nowSource: 'option' | 'latest-event' | 'empty-log';
  window: WorkWindow;
  repo: string | null;
  events: { lines: number; valid: number; invalid: number; invalidLines: number[]; inWindow: number };
  prs: number;
  patterns: WorkPattern[];
  judgements?: LoopJudgement[];
};

const isText = (value: unknown, allowEmpty: boolean): value is string =>
  typeof value === 'string' && (allowEmpty || value.trim().length > 0);

const epochOf = (ts: string): number => Date.parse(ts);

/** Returns the event when it is a valid work-event.v1, else null. Extra fields are dropped (tolerant reader). */
export const validateWorkEvent = (value: unknown): WorkEvent | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.schema !== WORK_EVENT_SCHEMA) return null;
  if (!isText(v.ts, false) || !/^\d{4}-\d{2}-\d{2}/.test(v.ts) || Number.isNaN(epochOf(v.ts))) return null;
  for (const field of ['repo', 'source', 'kind', 'key'] as const) {
    if (!isText(v[field], false)) return null;
  }
  for (const field of ['detail', 'ref'] as const) {
    if (!isText(v[field], true)) return null;
  }
  return {
    schema: WORK_EVENT_SCHEMA,
    ts: v.ts as string,
    repo: v.repo as string,
    source: v.source as string,
    kind: v.kind as string,
    key: v.key as string,
    detail: v.detail as string,
    ref: v.ref as string
  };
};

/** Parses JSONL text (LF or CRLF, optional BOM). Bad lines are skipped and counted, never thrown. */
export const parseWorkEvents = (text: string): ParsedWorkEvents => {
  const events: WorkEvent[] = [];
  const invalidLines: number[] = [];
  let lines = 0;
  let invalid = 0;
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  rows.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    lines += 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = null;
    }
    const event = validateWorkEvent(parsed);
    if (event) {
      events.push(event);
    } else {
      invalid += 1;
      if (invalidLines.length < MAX_INVALID_LINES_REPORTED) invalidLines.push(index + 1);
    }
  });
  return { events, lines, invalid, invalidLines };
};

const isMeta = (event: WorkEvent): boolean => (WORK_EVENT_META_KINDS as readonly string[]).includes(event.kind);

const PR_REF_PATTERNS = [/(?:^|[\s(])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)?#(\d+)\b/, /\/pull\/(\d+)\b/];

/** A stable PR id (`repo#n`) from an event ref, or null when the ref names no PR. */
export const prIdOf = (event: WorkEvent): string | null => {
  const hash = PR_REF_PATTERNS[0].exec(event.ref);
  if (hash) {
    const repo = (hash[1] ?? event.repo).split('/').pop() as string;
    return `${repo.toLowerCase()}#${hash[2]}`;
  }
  const pull = PR_REF_PATTERNS[1].exec(event.ref);
  return pull ? `${event.repo.toLowerCase()}#${pull[1]}` : null;
};

const round = (value: number): number => Math.round(value * 10_000) / 10_000;

const inRange = (event: WorkEvent, fromMs: number, toMs: number, inclusiveEnd: boolean): boolean => {
  const at = epochOf(event.ts);
  return at >= fromMs && (inclusiveEnd ? at <= toMs : at < toMs);
};

const countPrs = (events: WorkEvent[]): number => new Set(events.map(prIdOf).filter((id): id is string => id !== null)).size;

const byTs = (a: WorkEvent, b: WorkEvent): number => epochOf(a.ts) - epochOf(b.ts) || a.ref.localeCompare(b.ref);

const filterRepo = (events: WorkEvent[], repo: string | null): WorkEvent[] =>
  repo ? events.filter((event) => event.repo.toLowerCase() === repo.toLowerCase()) : events;

const uniqueSorted = (values: string[]): string[] => [...new Set(values)].sort((a, b) => a.localeCompare(b));

/**
 * Clusters non-meta events by key. Rank: distinct sources desc, then count desc, then key asc.
 * perPr divides by the distinct PRs named by ANY event in the window (null when none); perDay by the window length.
 */
export const clusterWorkEvents = (events: WorkEvent[], window: { fromMs: number; toMs: number; days: number }): { patterns: WorkPattern[]; prs: number; inWindow: WorkEvent[] } => {
  const inWindow = events.filter((event) => inRange(event, window.fromMs, window.toMs, true)).sort(byTs);
  const prs = countPrs(inWindow);
  const groups = new Map<string, WorkEvent[]>();
  for (const event of inWindow) {
    if (isMeta(event)) continue;
    const group = groups.get(event.key) ?? [];
    group.push(event);
    groups.set(event.key, group);
  }
  const patterns = [...groups.entries()].map(([key, group]): WorkPattern => {
    const sources = uniqueSorted(group.map((event) => event.source));
    const examples: string[] = [];
    for (const event of [group[0], group[group.length - 1], ...group]) {
      if (examples.length >= MAX_EXAMPLES) break;
      if (event.ref && !examples.includes(event.ref)) examples.push(event.ref);
    }
    return {
      key,
      count: group.length,
      sourceCount: sources.length,
      sources,
      repos: uniqueSorted(group.map((event) => event.repo)),
      kinds: uniqueSorted(group.map((event) => event.kind)),
      firstSeen: group[0].ts,
      lastSeen: group[group.length - 1].ts,
      examples,
      perPr: prs > 0 ? round(group.length / prs) : null,
      perDay: round(group.length / Math.max(1, window.days))
    };
  });
  patterns.sort((a, b) => b.sourceCount - a.sourceCount || b.count - a.count || a.key.localeCompare(b.key));
  return { patterns, prs, inWindow };
};

const judgeWindow = (all: WorkEvent[], key: string, fromMs: number, toMs: number, days: number, basis: 'per-pr' | 'per-day'): JudgeWindow => {
  const slice = all.filter((event) => inRange(event, fromMs, toMs, false));
  const count = slice.filter((event) => !isMeta(event) && event.key === key).length;
  const prs = countPrs(slice);
  const rate = basis === 'per-pr' ? (prs > 0 ? count / prs : 0) : count / days;
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), count, prs, rate: round(rate) };
};

/**
 * Judges one admitted change: the class rate over the JUDGE_AFTER_DAYS after `admittedAt` against the
 * JUDGE_BASELINE_DAYS before it. renew when the rate fell by at least JUDGE_MIN_DROP; expire otherwise
 * (or with no baseline); pending while the after-window is still open at `now`. Deterministic given `now`.
 */
export const judgeLoop = (
  events: WorkEvent[],
  change: { key: string; admittedAt: string; ref?: string },
  now: Date
): LoopJudgement => {
  const admittedMs = epochOf(change.admittedAt);
  const baseFrom = admittedMs - JUDGE_BASELINE_DAYS * DAY_MS;
  const afterTo = admittedMs + JUDGE_AFTER_DAYS * DAY_MS;
  const slices = [events.filter((e) => inRange(e, baseFrom, admittedMs, false)), events.filter((e) => inRange(e, admittedMs, afterTo, false))];
  const basis: 'per-pr' | 'per-day' = slices.every((slice) => countPrs(slice) > 0) ? 'per-pr' : 'per-day';
  const baseline = judgeWindow(events, change.key, baseFrom, admittedMs, JUDGE_BASELINE_DAYS, basis);
  const after = judgeWindow(events, change.key, admittedMs, afterTo, JUDGE_AFTER_DAYS, basis);
  const common = { key: change.key, admittedAt: new Date(admittedMs).toISOString(), ref: change.ref ?? '', basis, baseline, after };
  const exactBase = basis === 'per-pr' ? baseline.count / Math.max(1, baseline.prs) : baseline.count / JUDGE_BASELINE_DAYS;
  const exactAfter = basis === 'per-pr' ? (after.prs > 0 ? after.count / after.prs : 0) : after.count / JUDGE_AFTER_DAYS;
  const drop = baseline.count > 0 ? round((exactBase - exactAfter) / exactBase) : null;
  if (now.getTime() < afterTo) return { ...common, verdict: 'pending', reason: 'window-open', drop };
  if (drop === null) return { ...common, verdict: 'expire', reason: 'no-baseline', drop };
  const dropped = (exactBase - exactAfter) / exactBase >= JUDGE_MIN_DROP - 1e-9;
  return { ...common, verdict: dropped ? 'renew' : 'expire', reason: dropped ? 'dropped' : 'not-dropped', drop };
};

/** Judges every `change-admitted` event (its key names the targeted class), oldest first. */
export const judgeAdmittedChanges = (events: WorkEvent[], now: Date): LoopJudgement[] =>
  events
    .filter((event) => event.kind === 'change-admitted')
    .sort(byTs)
    .map((event) => judgeLoop(events, { key: event.key, admittedAt: event.ts, ref: event.ref }, now));

export type WorkPatternsOptions = { now?: Date; days?: number; repo?: string | null; judge?: boolean; limit?: number };

/** Parse + filter + cluster (+ judge). `now` defaults to the latest valid event, so output depends only on the input. */
export const buildWorkPatternsReport = (text: string, options: WorkPatternsOptions = {}): WorkPatternsReport => {
  const parsed = parseWorkEvents(text);
  const repo = options.repo?.trim() ? options.repo.trim() : null;
  const events = filterRepo(parsed.events, repo);
  const days = options.days && options.days > 0 ? Math.floor(options.days) : 30;
  let nowSource: WorkPatternsReport['nowSource'] = 'option';
  let nowMs = options.now?.getTime();
  if (nowMs === undefined) {
    const latest = parsed.events.reduce((max, event) => Math.max(max, epochOf(event.ts)), Number.NEGATIVE_INFINITY);
    nowSource = Number.isFinite(latest) ? 'latest-event' : 'empty-log';
    nowMs = Number.isFinite(latest) ? latest : 0;
  }
  const fromMs = nowMs - days * DAY_MS;
  const { patterns, prs, inWindow } = clusterWorkEvents(events, { fromMs, toMs: nowMs, days });
  const report: WorkPatternsReport = {
    schemaVersion: '1.0',
    command: 'patterns',
    mode: 'work-events',
    now: new Date(nowMs).toISOString(),
    nowSource,
    window: { from: new Date(fromMs).toISOString(), to: new Date(nowMs).toISOString(), days },
    repo,
    events: { lines: parsed.lines, valid: parsed.events.length, invalid: parsed.invalid, invalidLines: parsed.invalidLines, inWindow: inWindow.length },
    prs,
    patterns: options.limit && options.limit > 0 ? patterns.slice(0, options.limit) : patterns
  };
  if (options.judge) report.judgements = judgeAdmittedChanges(events, new Date(nowMs));
  return report;
};

/**
 * Brief hook point: up to `limit` one-line summaries of the top patterns, for an agent entry brief.
 * The agent-entry brief (packages/engine/src/agentEntry, separate lane) should call this; see docs/PATTERN_ENGINE.md.
 */
export const topPatternsForBrief = (report: Pick<WorkPatternsReport, 'patterns'>, limit = 3): string[] =>
  report.patterns.slice(0, Math.max(0, limit)).map((pattern) => {
    const example = pattern.examples[0] ? `; e.g. ${pattern.examples[0]}` : '';
    return `${pattern.key}: ${pattern.count} events from ${pattern.sourceCount} source(s) in ${pattern.repos.join(', ')}, last ${pattern.lastSeen.slice(0, 10)}${example}`;
  });
