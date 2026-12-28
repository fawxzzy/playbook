// Pattern engine over work events (work-event.v1). Pure: no file, clock or git access.
// Data in (one JSON event per line) -> recurring classes ranked -> measured loop (judgeLoop).
// Contract: packages/contracts/src/work-event.schema.json; docs: docs/PATTERN_ENGINE.md.

export const WORK_EVENT_SCHEMA = 'work-event.v1' as const;

/**
 * Event kinds that are bookkeeping, not a recurrence: never clustered, never a judge hit. Same set as the Claude-side lib's
 * INFO_KINDS (work-events-lib isInfo), held by the shared parity fixture, plus change-admitted (the admissions the judge reads;
 * the lib does not see those rows yet). pr-merged rows are the judge's per-PR denominator; review-verdict is a reviewer's
 * PASS/HOLD line; emulation-run is one harness run; ci-checked and baseline are writer bookkeeping rows.
 * Also bookkeeping: keys starting with `loop:` (the loop's own rows) and review-finding rows whose ref ends `:0` (the verdict
 * by the reviewer's ref rule; rows written before kind review-verdict existed), see isBookkeeping.
 * pr-opened is NOT bookkeeping (the lib clusters it).
 */
export const WORK_EVENT_META_KINDS = ['change-admitted', 'loop-result', 'pr-merged', 'review-verdict', 'emulation-run', 'ci-checked', 'baseline'] as const;

/**
 * Sources whose rows are periodic readings: each covers the `in Nd` days named in its detail (default 7) before its ts, and
 * carries its count as the weight `n`. Overlapping readings are dropped so each week counts once (see dedupeReadings).
 */
export const WORK_EVENT_READING_SOURCES = ['session-signal'] as const;

export const JUDGE_BASELINE_DAYS = 30;
export const JUDGE_AFTER_DAYS = 14;
export const JUDGE_MIN_DROP = 0.3;
/** Both windows need at least this many merged PRs (and, for a reading class, this many inside the covered days). */
export const JUDGE_MIN_PRS = 8;

const DAY_MS = 86_400_000;
const MAX_EXAMPLES = 3;
const MAX_INVALID_LINES_REPORTED = 20;
const MAX_WEIGHT = 100_000;
/** Weekly readings jitter by seconds to minutes; half a day of overlap between two readings is tolerated. */
const READING_GAP_SLACK_MS = 12 * 3_600_000;
const DEFAULT_READING_DAYS = 7;

export type WorkEvent = {
  schema: typeof WORK_EVENT_SCHEMA;
  ts: string;
  repo: string;
  source: string;
  kind: string;
  key: string;
  detail: string;
  ref: string;
  /** Optional weight (> 1); a reading row carries its count here. Absent = 1. */
  n?: number;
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
  /** Weighted occurrences (sum of `n`, 1 per row without one). */
  count: number;
  /** Rows in the cluster. */
  rows: number;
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

/**
 * One judge window. count = weighted hits of the class; prs = merged PRs (pr-merged rows) in the window.
 * Reading hits (signalHits, part of count) are divided by the PRs merged inside the days the kept readings cover
 * (coveredPrs over coveredDays), other hits by prs; rate is the sum of the two per-PR rates.
 */
export type JudgeWindow = { from: string; to: string; count: number; prs: number; rate: number; signalHits: number; coveredPrs: number; coveredDays: number };

export type LoopJudgementReason = 'dropped' | 'not-dropped' | 'no-baseline' | 'window-open' | 'too-few-prs' | 'too-few-covered-prs' | 'no-admission-date';

export type LoopJudgement = {
  key: string;
  /** Repos judged; ['*'] = every repo. */
  repos: string[];
  admittedAt: string;
  ref: string;
  verdict: 'renew' | 'expire' | 'pending';
  reason: LoopJudgementReason;
  baseline: JudgeWindow;
  after: JudgeWindow;
  /** Fractional drop of the per-PR rate, baseline to after (0.5 = halved; negative = rose); null when the baseline rate is 0. */
  drop: number | null;
};

export type JudgeOptions = {
  /** Only rows from these sources count as hits (default: every source). Bookkeeping kinds never count. */
  sources?: readonly string[] | null;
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
  const event: WorkEvent = {
    schema: WORK_EVENT_SCHEMA,
    ts: v.ts as string,
    repo: v.repo as string,
    source: v.source as string,
    kind: v.kind as string,
    key: v.key as string,
    detail: v.detail as string,
    ref: v.ref as string
  };
  const n = Number(v.n);
  if (v.n !== undefined && v.n !== null && Number.isFinite(n) && n > 1) event.n = Math.min(MAX_WEIGHT, n);
  return event;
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
/** A review-finding row whose ref ends `:0` is the review verdict (finding 0), whatever its kind. */
const isReviewVerdictRow = (event: WorkEvent): boolean => event.source === 'review-finding' && /:0$/.test(event.ref);
/** Never a pattern and never a judge hit: meta/bookkeeping kinds, review verdict rows and the loop's own `loop:` keys. */
const isBookkeeping =(event: WorkEvent): boolean => isMeta(event) || isReviewVerdictRow(event) || event.key.startsWith('loop:');
const isReading = (event: WorkEvent): boolean => (WORK_EVENT_READING_SOURCES as readonly string[]).includes(event.source);
const weightOf = (event: WorkEvent): number => (Number(event.n) > 1 ? Number(event.n) : 1);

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

/** Half-open [fromMs, toMs). */
const inWindow = (event: WorkEvent, fromMs: number, toMs: number): boolean => {
  const at = epochOf(event.ts);
  return at >= fromMs && at < toMs;
};

const countPrs = (events: WorkEvent[]): number => new Set(events.map(prIdOf).filter((id): id is string => id !== null)).size;

const byTs = (a: WorkEvent, b: WorkEvent): number => epochOf(a.ts) - epochOf(b.ts) || a.ref.localeCompare(b.ref);

const filterRepo = (events: WorkEvent[], repo: string | null): WorkEvent[] =>
  repo ? events.filter((event) => event.repo.toLowerCase() === repo.toLowerCase()) : events;

const uniqueSorted = (values: string[]): string[] => [...new Set(values)].sort((a, b) => a.localeCompare(b));

const readingDaysOf = (event: WorkEvent): number => Number((/\bin (\d+)d\b/.exec(event.detail) ?? [])[1]) || DEFAULT_READING_DAYS;

/** Reading timestamp -> the longest span (days) any row of that reading names, over reading rows in [fromMs, toMs). */
const readingSpans = (events: WorkEvent[], fromMs: number, toMs: number): Map<number, number> => {
  const spans = new Map<number, number>();
  for (const event of events) {
    if (!isReading(event) || !inWindow(event, fromMs, toMs)) continue;
    const at = epochOf(event.ts);
    spans.set(at, Math.max(spans.get(at) ?? 0, readingDaysOf(event)));
  }
  return spans;
};

/**
 * Drops overlapping readings in [fromMs, toMs): newest reading first, then each older one only if it ends at least its span
 * (less half a day of slack) before the last kept one, so every calendar week counts once. Readings are chosen over ALL reading
 * rows given (any repo, any class), so a repo or class filter afterwards sees the same readings. Other rows pass through.
 */
export const dedupeReadings = (events: WorkEvent[], fromMs: number, toMs: number): WorkEvent[] => {
  const spans = readingSpans(events, fromMs, toMs);
  const keep = new Set<number>();
  let floor = Number.POSITIVE_INFINITY;
  for (const at of [...spans.keys()].sort((a, b) => b - a)) {
    if (at > floor) continue;
    keep.add(at);
    floor = at - (spans.get(at) as number) * DAY_MS + READING_GAP_SLACK_MS;
  }
  return events.filter((event) => !isReading(event) || keep.has(epochOf(event.ts)));
};

/**
 * Clusters events in [fromMs, toMs] by key (bookkeeping rows excluded, overlapping readings dropped first, then the optional
 * repo filter). Rank: distinct sources desc, then weighted count desc, then key asc.
 * perPr divides the weighted count by the distinct PRs named by ANY event in the window (null when none); perDay by the window length.
 */
export const clusterWorkEvents = (
  events: WorkEvent[],
  window: { fromMs: number; toMs: number; days: number },
  repo: string | null = null
): { patterns: WorkPattern[]; prs: number; inWindow: WorkEvent[] } => {
  const endMs = window.toMs + 1;
  const kept = filterRepo(dedupeReadings(events, window.fromMs, endMs), repo);
  const inWin = kept.filter((event) => inWindow(event, window.fromMs, endMs)).sort(byTs);
  const prs = countPrs(inWin);
  const groups = new Map<string, WorkEvent[]>();
  for (const event of inWin) {
    if (isBookkeeping(event)) continue;
    const group = groups.get(event.key) ?? [];
    group.push(event);
    groups.set(event.key, group);
  }
  const patterns = [...groups.entries()].map(([key, group]): WorkPattern => {
    const sources = uniqueSorted(group.map((event) => event.source));
    const count = group.reduce((sum, event) => sum + weightOf(event), 0);
    const examples: string[] = [];
    for (const event of [group[0], group[group.length - 1], ...group]) {
      if (examples.length >= MAX_EXAMPLES) break;
      if (event.ref && !examples.includes(event.ref)) examples.push(event.ref);
    }
    return {
      key,
      count,
      rows: group.length,
      sourceCount: sources.length,
      sources,
      repos: uniqueSorted(group.map((event) => event.repo)),
      kinds: uniqueSorted(group.map((event) => event.kind)),
      firstSeen: group[0].ts,
      lastSeen: group[group.length - 1].ts,
      examples,
      perPr: prs > 0 ? round(count / prs) : null,
      perDay: round(count / Math.max(1, window.days))
    };
  });
  patterns.sort((a, b) => b.sourceCount - a.sourceCount || b.count - a.count || a.key.localeCompare(b.key));
  return { patterns, prs, inWindow: inWin };
};

const matchesRepos = (event: WorkEvent, repos: readonly string[]): boolean => repos.includes('*') || repos.includes(event.repo);

/** Distinct merged PRs (pr-merged rows) in [fromMs, toMs) for `repos`; a row whose ref names no PR counts once by its ref/ts. */
const mergedPrs = (events: WorkEvent[], repos: readonly string[], fromMs: number, toMs: number): number =>
  new Set(
    events
      .filter((event) => event.kind === 'pr-merged' && matchesRepos(event, repos) && inWindow(event, fromMs, toMs))
      .map((event) => prIdOf(event) ?? `${event.repo}|${event.ref}|${event.ts}`)
  ).size;

/** Union of [start, end) intervals, merged and sorted. */
const unionIntervals = (intervals: Array<[number, number]>): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
};

type ExactWindow = JudgeWindow & { exactRate: number };

/** Weighted hits of `key` in [fromMs, toMs) for `repos`, per merged PR (reading hits per PR merged inside the covered days). */
const judgeWindow = (events: WorkEvent[], key: string, repos: readonly string[], fromMs: number, toMs: number, options: JudgeOptions): ExactWindow => {
  const kept = dedupeReadings(events, fromMs, toMs);
  let otherHits = 0;
  let signalHits = 0;
  for (const event of kept) {
    if (event.key !== key || isBookkeeping(event) || !matchesRepos(event, repos) || !inWindow(event, fromMs, toMs)) continue;
    if (options.sources && !options.sources.includes(event.source)) continue;
    if (isReading(event)) signalHits += weightOf(event);
    else otherHits += weightOf(event);
  }
  const covered = unionIntervals([...readingSpans(kept, fromMs, toMs).entries()].map(([at, days]): [number, number] => [at - days * DAY_MS, at + 1]));
  const coveredPrs = covered.reduce((sum, [a, b]) => sum + mergedPrs(events, repos, a, b), 0);
  const coveredDays = Math.round((covered.reduce((sum, [a, b]) => sum + (b - a), 0) / DAY_MS) * 10) / 10;
  const prs = mergedPrs(events, repos, fromMs, toMs);
  const exactRate = (prs ? otherHits / prs : 0) + (coveredPrs ? signalHits / coveredPrs : 0);
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), count: otherHits + signalHits, prs, rate: round(exactRate), signalHits, coveredPrs, coveredDays, exactRate };
};

const publicWindow = (window: ExactWindow): JudgeWindow => {
  const { from, to, count, prs, rate, signalHits, coveredPrs, coveredDays } = window;
  return { from, to, count, prs, rate, signalHits, coveredPrs, coveredDays };
};

/**
 * Judges one admitted change: the class rate per merged PR over the JUDGE_AFTER_DAYS after `admittedAt` against the
 * JUDGE_BASELINE_DAYS before it. Order: pending while the after-window is open at `now`; expire with fewer than JUDGE_MIN_PRS
 * merged PRs on either side (or, for a reading class, inside the covered days); expire with no baseline hits; renew when the
 * rate fell by at least JUDGE_MIN_DROP; expire otherwise. Deterministic given `now`. Same method as the Claude-side
 * work-events-lib judgeClass (parity fixture: test/fixtures/work-events-parity).
 */
export const judgeLoop = (
  events: WorkEvent[],
  change: { key: string; admittedAt: string; ref?: string; repos?: readonly string[] },
  now: Date,
  options: JudgeOptions = {}
): LoopJudgement => {
  const repos = change.repos && change.repos.length ? [...change.repos] : ['*'];
  const admittedMs = epochOf(change.admittedAt);
  const nowMs = now.getTime();
  const afterTo = admittedMs + JUDGE_AFTER_DAYS * DAY_MS;
  const empty: ExactWindow = { from: '', to: '', count: 0, prs: 0, rate: 0, signalHits: 0, coveredPrs: 0, coveredDays: 0, exactRate: 0 };
  if (!Number.isFinite(admittedMs)) {
    return { key: change.key, repos, admittedAt: change.admittedAt, ref: change.ref ?? '', verdict: 'expire', reason: 'no-admission-date', baseline: publicWindow(empty), after: publicWindow(empty), drop: null };
  }
  const baseline = judgeWindow(events, change.key, repos, admittedMs - JUDGE_BASELINE_DAYS * DAY_MS, admittedMs, options);
  const after = judgeWindow(events, change.key, repos, admittedMs, Math.min(afterTo, nowMs), options);
  const change_ = baseline.exactRate ? after.exactRate / baseline.exactRate - 1 : null;
  const result = (verdict: LoopJudgement['verdict'], reason: LoopJudgementReason): LoopJudgement => ({
    key: change.key,
    repos,
    admittedAt: new Date(admittedMs).toISOString(),
    ref: change.ref ?? '',
    verdict,
    reason,
    baseline: publicWindow(baseline),
    after: publicWindow(after),
    // + 0 turns -0 (no change) into 0
    drop: change_ === null ? null : round(-change_) + 0
  });
  if (nowMs < afterTo) return result('pending', 'window-open');
  if (baseline.prs < JUDGE_MIN_PRS || after.prs < JUDGE_MIN_PRS) return result('expire', 'too-few-prs');
  if ((baseline.signalHits || after.signalHits) && (baseline.coveredPrs < JUDGE_MIN_PRS || after.coveredPrs < JUDGE_MIN_PRS)) return result('expire', 'too-few-covered-prs');
  if (!baseline.count) return result('expire', 'no-baseline');
  if ((change_ as number) <= -JUDGE_MIN_DROP) return result('renew', 'dropped');
  return result('expire', 'not-dropped');
};

/** The repos a change-admitted row targets: its repo, or every repo for `global` / `*`. */
const reposOfChange = (event: WorkEvent): string[] => (event.repo === 'global' || event.repo === '*' ? ['*'] : [event.repo]);

/** Judges every `change-admitted` event (its key names the targeted class, its repo the scope), oldest first. */
export const judgeAdmittedChanges = (events: WorkEvent[], now: Date, options: JudgeOptions = {}): LoopJudgement[] =>
  events
    .filter((event) => event.kind === 'change-admitted')
    .sort(byTs)
    .map((event) => judgeLoop(events, { key: event.key, admittedAt: event.ts, ref: event.ref, repos: reposOfChange(event) }, now, options));

export type WorkPatternsOptions = { now?: Date; days?: number; repo?: string | null; judge?: boolean; limit?: number; judgeSources?: readonly string[] | null };

/** Parse + filter + cluster (+ judge). `now` defaults to the latest valid event, so output depends only on the input. */
export const buildWorkPatternsReport = (text: string, options: WorkPatternsOptions = {}): WorkPatternsReport => {
  const parsed = parseWorkEvents(text);
  const repo = options.repo?.trim() ? options.repo.trim() : null;
  const days = options.days && options.days > 0 ? Math.floor(options.days) : 30;
  let nowSource: WorkPatternsReport['nowSource'] = 'option';
  let nowMs = options.now?.getTime();
  if (nowMs === undefined) {
    const latest = parsed.events.reduce((max, event) => Math.max(max, epochOf(event.ts)), Number.NEGATIVE_INFINITY);
    nowSource = Number.isFinite(latest) ? 'latest-event' : 'empty-log';
    nowMs = Number.isFinite(latest) ? latest : 0;
  }
  const fromMs = nowMs - days * DAY_MS;
  // readings are deduped over every repo before the repo filter, so a filtered report sees the same readings
  const { patterns, prs, inWindow: inWin } = clusterWorkEvents(parsed.events, { fromMs, toMs: nowMs, days }, repo);
  const report: WorkPatternsReport = {
    schemaVersion: '1.0',
    command: 'patterns',
    mode: 'work-events',
    now: new Date(nowMs).toISOString(),
    nowSource,
    window: { from: new Date(fromMs).toISOString(), to: new Date(nowMs).toISOString(), days },
    repo,
    events: { lines: parsed.lines, valid: parsed.events.length, invalid: parsed.invalid, invalidLines: parsed.invalidLines, inWindow: inWin.length },
    prs,
    patterns: options.limit && options.limit > 0 ? patterns.slice(0, options.limit) : patterns
  };
  if (options.judge) {
    const judgements = judgeAdmittedChanges(parsed.events, new Date(nowMs), { sources: options.judgeSources ?? null });
    report.judgements = repo ? judgements.filter((j) => j.repos.includes('*') || j.repos.some((r) => r.toLowerCase() === repo.toLowerCase())) : judgements;
  }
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
