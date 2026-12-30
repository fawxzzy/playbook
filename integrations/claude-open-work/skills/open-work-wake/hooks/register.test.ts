import { describe, test, expect, mock } from 'claude-code/testing'
import type { On } from 'claude-code'
import {
  quietDecide, quietMsFrom, quietSince, isOwnerText, parseLastPostAt, buildQuietPrompt, QUIET_MS, QUIET_COOLDOWN_MS, type QuietState,
  decide, buildPrompt, parseRecord, parseNow, openItems, idleMsFrom, resetState,
  AGENT_BLOCK_MS, SHELL_IDLE_MS, IDLE_MS, COOLDOWN_MS, MAX_WAKES_PER_HOUR, PROMPT_MAX, TICK_MS,
  type DecideState, type OpenWorkRecord,
} from './register'

// Every world noun the plugin touches is answered here, in memory, by hooks that sit beneath the plugin.
// Nothing reaches the real state dir, log or session.

const T0 = 1_800_000_000_000
const SID = 'abcdef12-0000-0000-0000-000000000000'
const DIR = 'C:/Users/zjhre/.claude/state/open-work'
const LOGF = 'C:/Users/zjhre/.claude/state/open-work-wake.log'
const MIN = 60_000

const rec = (states: Array<'open' | 'zac' | 'done'>, over: Partial<OpenWorkRecord> = {}): OpenWorkRecord => ({
  v: 1, sid: SID, project: 'playbook', doneMeans: 'merged and deployed',
  items: states.map((state, n) => ({ id: `i${n + 1}`, text: `item ${n + 1}`, state, need: state === 'zac' ? 'Zac decides' : undefined })),
  updated: '2026-12-29T10:00:00Z', ...over,
})

// A state where every gate passes; each test breaks exactly one.
const ready = (over: Partial<DecideState> = {}): DecideState => ({
  now: T0, off: false, record: rec(['open']), mainRunning: false, idleSince: T0 - IDLE_MS - 1, idleMs: IDLE_MS,
  busyAgents: 0, nowAgents: 0, nowOther: 0, draft: '', lastWake: 0, wakes: [], ...over,
})

describe('decide: every must-be-true and every skip reason', () => {
  test('idle + open item + nothing running + empty draft -> wake', () => {
    expect(decide(ready())).toEqual({ wake: true, reason: 'woke' })
  })
  test('exactly at the idle threshold wakes; one ms short does not', () => {
    expect(decide(ready({ idleSince: T0 - IDLE_MS })).wake).toBe(true)
    expect(decide(ready({ idleSince: T0 - IDLE_MS + 1 }))).toEqual({ wake: false, reason: 'idle-too-short' })
  })
  const skips: Array<[string, Partial<DecideState>]> = [
    ['off', { off: true }],
    ['no-record', { record: undefined }],
    ['no-open-items', { record: rec([]) }],
    ['no-open-items', { record: rec(['done', 'done']) }],
    ['only-parked', { record: rec(['zac']) }],
    ['only-parked', { record: rec(['zac', 'done', 'zac']) }],
    ['turn-running', { mainRunning: true }],
    ['idle-too-short', { idleSince: T0 - 7 * MIN }],
    ['idle-too-short', { idleSince: 0 }],
    ['busy-agents', { busyAgents: 1 }],
    ['draft', { draft: 'half a thought' }],
    ['cooldown', { lastWake: T0 - COOLDOWN_MS + 1, wakes: [T0 - COOLDOWN_MS + 1] }],
    ['hourly-cap', { lastWake: T0 - 20 * MIN, wakes: [T0 - 59 * MIN, T0 - 40 * MIN, T0 - 20 * MIN] }],
  ]
  for (const [reason, over] of skips) {
    test(`skip: ${reason} ${JSON.stringify(over).slice(0, 60)}`, () => {
      expect(decide(ready(over))).toEqual({ wake: false, reason })
    })
  }
  test('parked items never wake, even beside done ones, but one open item beside parked ones does', () => {
    expect(decide(ready({ record: rec(['zac', 'open']) })).wake).toBe(true)
    expect(decide(ready({ record: rec(['zac', 'zac']) })).wake).toBe(false)
  })
  test('state/now: a running agent blocks the wake until idle reaches 90 min (60 min = no wake, 91 = wake)', () => {
    expect(AGENT_BLOCK_MS).toBe(90 * MIN)
    expect(decide(ready({ nowAgents: 1, idleSince: T0 - 60 * MIN }))).toEqual({ wake: false, reason: 'busy-agents-now' })
    expect(decide(ready({ nowAgents: 1, idleSince: T0 - AGENT_BLOCK_MS + 1 }))).toEqual({ wake: false, reason: 'busy-agents-now' })
    expect(decide(ready({ nowAgents: 1, idleSince: T0 - AGENT_BLOCK_MS })).wake).toBe(true)
    expect(decide(ready({ nowAgents: 1, nowOther: 2, idleSince: T0 - 60 * MIN })).reason).toBe('busy-agents-now') // agent rule wins over shell rule
  })
  test('state/now: shell/monitor/task only raise the idle threshold to 25 min (10 min = no wake, 26 min = wake)', () => {
    expect(SHELL_IDLE_MS).toBe(25 * MIN)
    expect(decide(ready({ nowOther: 1, idleSince: T0 - 10 * MIN }))).toEqual({ wake: false, reason: 'background-running' })
    expect(decide(ready({ nowOther: 3, idleSince: T0 - SHELL_IDLE_MS + 1 }))).toEqual({ wake: false, reason: 'background-running' })
    expect(decide(ready({ nowOther: 1, idleSince: T0 - 26 * MIN })).wake).toBe(true)
    expect(decide(ready({ nowOther: 0, idleSince: T0 - 10 * MIN })).wake).toBe(true) // no background work: the plain 8 min
    expect(decide(ready({ nowOther: 1, idleSince: T0 - 5 * MIN })).reason).toBe('idle-too-short') // below the base threshold, the base reason
  })
  test('state/now: the live agent list still blocks without any time limit', () => {
    expect(decide(ready({ busyAgents: 1, idleSince: T0 - 500 * MIN }))).toEqual({ wake: false, reason: 'busy-agents' })
  })
  test('parseNow: counts running non-keep items by type; keep:true, bad rows and junk are ignored', () => {
    const t = JSON.stringify({ at: 'x', event: 'Stop', running: [
      { type: 'subagent', what: 'a', keep: false }, { type: 'workflow', what: 'b', keep: false }, { type: 'agent', what: 'c' },
      { type: 'shell', what: 'd', keep: false }, { type: 'monitor', what: 'e', keep: true }, { type: 'task', what: 'f', keep: false },
      { type: 'subagent', what: 'g', keep: true }, null, 'x',
    ] })
    expect(parseNow(t)).toEqual({ agents: 3, other: 2 })
    expect(parseNow('﻿' + t)).toEqual({ agents: 3, other: 2 })
    expect(parseNow('{bad')).toEqual({ agents: 0, other: 0 })
    expect(parseNow(undefined)).toEqual({ agents: 0, other: 0 })
    expect(parseNow(JSON.stringify({ running: 'no' }))).toEqual({ agents: 0, other: 0 })
  })
  test('whitespace-only draft counts as empty', () => {
    expect(decide(ready({ draft: '  \n ' })).wake).toBe(true)
  })
  test('cooldown ends at 15 min; wakes older than an hour leave the rolling cap', () => {
    expect(decide(ready({ lastWake: T0 - COOLDOWN_MS, wakes: [T0 - 61 * MIN, T0 - 30 * MIN, T0 - COOLDOWN_MS] })).wake).toBe(true)
    expect(MAX_WAKES_PER_HOUR).toBe(3)
  })
  test('gate order: off beats everything; busy beats draft beats cooldown', () => {
    expect(decide(ready({ off: true, record: undefined })).reason).toBe('off')
    expect(decide(ready({ busyAgents: 2, draft: 'x', lastWake: T0 - MIN, wakes: [T0 - MIN] })).reason).toBe('busy-agents')
    expect(decide(ready({ draft: 'x', lastWake: T0 - MIN, wakes: [T0 - MIN] })).reason).toBe('draft')
  })
})

describe('helpers', () => {
  test('parseRecord: valid, BOM, wrong version, garbage, bad items dropped', () => {
    const good = JSON.stringify(rec(['open', 'zac']))
    expect(parseRecord(good)?.items).toHaveLength(2)
    expect(parseRecord('\ufeff' + good)?.items).toHaveLength(2)
    expect(parseRecord(JSON.stringify({ ...rec(['open']), v: 2 }))).toBeUndefined()
    expect(parseRecord('{not json')).toBeUndefined()
    expect(parseRecord(undefined)).toBeUndefined()
    const mixed = parseRecord(JSON.stringify({ v: 1, items: [{ id: 'a', state: 'open', text: 't' }, { id: 'b', state: 'bogus' }, { state: 'open' }, null] }))
    expect(mixed?.items.map(i => i.id)).toEqual(['a'])
    expect(openItems(mixed)).toHaveLength(1)
  })
  test('idleMsFrom: env override in minutes, bad values keep the default', () => {
    expect(idleMsFrom(undefined)).toBe(IDLE_MS)
    expect(idleMsFrom('')).toBe(IDLE_MS)
    expect(idleMsFrom('abc')).toBe(IDLE_MS)
    expect(idleMsFrom('0')).toBe(IDLE_MS)
    expect(idleMsFrom('2')).toBe(2 * MIN)
    expect(idleMsFrom('0.5')).toBe(30_000)
  })
  test('buildPrompt: names idle minutes, ids, text, both commands; capped at 900 chars even for a huge list', () => {
    const r = rec(['open', 'open']).items
    const p = buildPrompt(12, r)
    expect(p.startsWith('[open-work-wake] You have been idle 12 min and these items are still open: i1: item 1; i2: item 2.')).toBe(true)
    expect(p).toContain('open-work.mjs done <id> --evidence "<what proves it>"')
    expect(p).toContain('open-work.mjs park <id> --need "<exact thing>"')
    expect(p).not.toContain('\n')
    const big = Array.from({ length: 40 }, (_, n) => ({ id: `i${n + 1}`, text: 'x'.repeat(400) + '\n\nmore', state: 'open' as const }))
    const pb = buildPrompt(99, big)
    expect(pb.length).toBeLessThanOrEqual(PROMPT_MAX)
    expect(pb).toContain('more)') // "(+N more)"
    expect(pb).toContain('i1:')
    expect(buildPrompt(8, [{ id: 'i1', text: 'y'.repeat(2000), state: 'open' }]).length).toBeLessThanOrEqual(PROMPT_MAX)
  })
})

// ---------------------------------------------------------------- in the engine

type World = {
  files: Map<string, string>
  submits: string[]
  draft: string
  agents: Array<{ id?: string; status: string }>
  env: Record<string, string>
  sid: string
  clock: ReturnType<typeof mock.clock>
  log: () => Array<Record<string, any>>
}

function world(on: On, record: OpenWorkRecord | undefined, over: Partial<World> = {}): World {
  resetState()
  const clock = mock.clock(on, { now: T0 })
  const w: World = {
    files: new Map(), submits: [], draft: '', agents: [], env: { OPEN_WORK_WAKE_IDLE_MIN: '8', SESSION_POST: 'off' }, sid: SID, clock, // the quiet rule is off by default so the wake tests count only wakes
    log: () => (w.files.get(LOGF) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l)),
    ...over,
  }
  if (record) w.files.set(`${DIR}/${w.sid}.json`, JSON.stringify(record))
  const norm = (p: string) => p.split(String.fromCharCode(92)).join('/')
  on('session.id', () => ({ value: w.sid }))
  on('agent.list', () => ({ value: w.agents as any }))
  on('prompt.read', () => ({ value: { text: w.draft, cursor: 0 } as any }))
  on('prompt.submit', (_$, e) => {
    w.submits.push(e.text)
    return { text: e.text }
  })
  on('env.get', (_$, e) => ({ value: w.env[e.name] }))
  on('fs.read', (_$, e) => {
    const t = w.files.get(norm(e.path))
    if (t === undefined) throw new Error(`ENOENT ${e.path}`)
    return { value: t }
  })
  on('fs.write', (_$, e) => {
    w.files.set(norm(e.path), e.text)
    return { value: undefined }
  })
  on('fs.exists', (_$, e) => ({ value: w.files.has(norm(e.path)) }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  return w
}

const start = ($: any) => $.session.start({ cwd: 'C:/x', surface: null, isInteractive: true })
const endTurn = ($: any, turnId = 't1') => $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, turnId })

describe('in the engine', () => {
  test('a session that would have stalled: idle 8+ min with an open item is woken, once, without anyone typing', async ($, on) => {
    const w = world(on, rec(['open', 'zac']))
    await start($)
    await endTurn($) // "waiting" turn ends, items still open
    await w.clock.advance(7 * MIN)
    expect(w.submits).toHaveLength(0) // not idle long enough yet
    await w.clock.advance(2 * MIN) // 9 min idle
    expect(w.submits).toHaveLength(1)
    expect(w.submits[0]).toContain('[open-work-wake] You have been idle')
    expect(w.submits[0]).toContain('i1: item 1')
    expect(w.submits[0]).not.toContain('i2:') // the parked one is not listed
    const wokeLines = w.log().filter(l => l.decision === 'woke')
    expect(wokeLines).toHaveLength(1)
    expect(wokeLines[0].items).toEqual(['i1'])
    expect(wokeLines[0].sid).toBe('abcdef12')
    await w.clock.advance(10 * MIN) // cooldown: no second wake inside 15 min
    expect(w.submits).toHaveLength(1)
    expect(w.log().some(l => l.decision === 'skipped:cooldown')).toBe(true)
  })

  test('the wake turn itself resets idle: after the prompt runs, the next wake needs 15 min cooldown AND 8 min idle', async ($, on) => {
    const w = world(on, rec(['open']))
    await start($)
    await w.clock.advance(9 * MIN)
    expect(w.submits).toHaveLength(1)
    await $.turn.start({ text: w.submits[0], turnId: 'w1' })
    await w.clock.advance(5 * MIN) // the woken turn is running: never a second wake
    expect(w.submits).toHaveLength(1)
    await endTurn($, 'w1')
    await w.clock.advance(7 * MIN) // 12 min after the wake: cooldown still holds
    expect(w.submits).toHaveLength(1)
    await w.clock.advance(5 * MIN) // 17 min after the wake, 12 idle
    expect(w.submits).toHaveLength(2)
  })

  test('session.start writes the load marker line', async ($, on) => {
    const w = world(on, rec(['done']))
    await start($)
    expect(w.log().filter(l => l.decision === 'loaded')).toEqual([expect.objectContaining({ sid: 'abcdef12', idleMin: 8 })])
  })

  test('only done items -> never woken', async ($, on) => {
    const w = world(on, rec(['done']))
    await start($)
    await w.clock.advance(30 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('only items parked for Zac -> never woken', async ($, on) => {
    const w = world(on, rec(['zac', 'zac']))
    await start($)
    await w.clock.advance(30 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('no record for this session -> never woken', async ($, on) => {
    const w = world(on, undefined)
    await start($)
    await w.clock.advance(30 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('state/now: a running shell holds the wake until 25 min idle; an agent holds it until 90; keep items never hold', async ($, on) => {
    const w = world(on, rec(['open']))
    w.files.set('C:/Users/zjhre/.claude/state/now/' + SID + '.json', JSON.stringify({ at: 'x', event: 'Stop', running: [{ type: 'shell', what: 'wait', keep: false }, { type: 'monitor', what: 'artifact', keep: true }] }))
    await start($)
    await w.clock.advance(24 * MIN)
    expect(w.submits).toHaveLength(0)
    expect(w.log().some(l => l.decision === 'skipped:background-running')).toBe(true)
    await w.clock.advance(2 * MIN) // 26 min idle
    expect(w.submits).toHaveLength(1)
    expect(w.log().find(l => l.decision === 'woke')?.nowOther).toBe(1)
  })

  test('state/now: a running subagent holds the wake at 60 min idle, releases at 90', async ($, on) => {
    const w = world(on, rec(['open']))
    w.files.set('C:/Users/zjhre/.claude/state/now/' + SID + '.json', JSON.stringify({ running: [{ type: 'subagent', what: 'lane', keep: false }] }))
    await start($)
    await w.clock.advance(60 * MIN)
    expect(w.submits).toHaveLength(0)
    await w.clock.advance(31 * MIN)
    expect(w.submits).toHaveLength(1)
  })

  test('a busy subagent holds the wake; when it finishes the wake comes; an ended agent does not hold', async ($, on) => {
    const w = world(on, rec(['open']), { agents: [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'completed' }] })
    await start($)
    await w.clock.advance(20 * MIN)
    expect(w.submits).toHaveLength(0)
    expect(w.log().some(l => l.decision === 'skipped:busy-agents')).toBe(true)
    w.agents = [{ id: 'a1', status: 'completed' }]
    await w.clock.advance(2 * MIN)
    expect(w.submits).toHaveLength(1)
  })

  test('waiting and pending agents are busy too', async ($, on) => {
    const w = world(on, rec(['open']), { agents: [{ status: 'waiting' }, { status: 'pending' }] })
    await start($)
    await w.clock.advance(20 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('a draft in the prompt box holds the wake', async ($, on) => {
    const w = world(on, rec(['open']), { draft: 'Zac is typing' })
    await start($)
    await w.clock.advance(20 * MIN)
    expect(w.submits).toHaveLength(0)
    expect(w.log().some(l => l.decision === 'skipped:draft')).toBe(true)
    w.draft = ''
    await w.clock.advance(2 * MIN)
    expect(w.submits).toHaveLength(1)
  })

  test('kill switch: env OPEN_WORK_WAKE=off', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE: 'off', OPEN_WORK_WAKE_IDLE_MIN: '8' } })
    await start($)
    await w.clock.advance(30 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('kill switch: the _off file; removing it wakes within a tick', async ($, on) => {
    const w = world(on, rec(['open']))
    w.files.set(`${DIR}/_off`, '')
    await start($)
    await w.clock.advance(30 * MIN)
    expect(w.submits).toHaveLength(0)
    w.files.delete(`${DIR}/_off`)
    await w.clock.advance(2 * MIN)
    expect(w.submits).toHaveLength(1)
  })

  test('at most 3 wakes per rolling hour', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '1', SESSION_POST: 'off' } })
    await start($)
    await w.clock.advance(50 * MIN) // 1 min idle, 15 min cooldown: wakes at ~1, 16, 31, 46 -> cap stops the 4th
    expect(w.submits).toHaveLength(3)
    expect(w.log().some(l => l.decision === 'skipped:hourly-cap')).toBe(true)
    await w.clock.advance(20 * MIN) // the first wake leaves the rolling hour
    expect(w.submits).toHaveLength(4)
  })

  test('after /clear the session id changes: the record is looked up by the CURRENT id', async ($, on) => {
    const w = world(on, rec(['done']))
    await start($)
    await w.clock.advance(MIN)
    const NEW = 'bbbbbbbb-1111-1111-1111-111111111111'
    w.sid = NEW // process goes on under a new id; the SessionStart hook copied the record to it
    w.files.set(`${DIR}/${NEW}.json`, JSON.stringify(rec(['open'], { sid: NEW })))
    await w.clock.advance(10 * MIN)
    expect(w.submits).toHaveLength(1)
    expect(w.log().find(l => l.decision === 'woke')?.sid).toBe('bbbbbbbb')
  })

  test('only the main loop counts: a subagent turn start/end does not reset or hold idle', async ($, on) => {
    const w = world(on, rec(['open']))
    await start($)
    await $.turn.start({ text: 'agent work', turnId: 'a1', agentId: 'ag1' })
    await w.clock.advance(9 * MIN)
    expect(w.submits).toHaveLength(1)
  })

  test('a main turn that is running (long tool call) blocks the wake', async ($, on) => {
    const w = world(on, rec(['open']))
    await start($)
    await $.turn.start({ text: 'long work', turnId: 't9' })
    await w.clock.advance(30 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('skip lines are throttled: one per reason per 10 min (quiet reasons hourly)', async ($, on) => {
    const w = world(on, rec(['open']), { draft: 'typing' })
    await start($)
    await w.clock.advance(35 * MIN)
    const drafts = w.log().filter(l => l.decision === 'skipped:draft')
    expect(drafts.length).toBeGreaterThanOrEqual(2)
    expect(drafts.length).toBeLessThanOrEqual(4)
    expect(TICK_MS).toBe(60_000)
  })

  test('quiet skip reasons are logged at most hourly', async ($, on) => {
    const w = world(on, rec(['done']))
    await start($)
    await w.clock.advance(50 * MIN)
    expect(w.log().filter(l => l.decision === 'skipped:no-open-items')).toHaveLength(1)
  })

  test('wake history is rebuilt from the log after a reload: cooldown still holds', async ($, on) => {
    const w = world(on, rec(['open']))
    w.files.set(LOGF, JSON.stringify({ at: new Date(T0 - 2 * MIN).toISOString(), decision: 'woke', sid: 'abcdef12' }) + '\n')
    await start($)
    await w.clock.advance(12 * MIN) // idle ok, but the wake was 14 min ago at the 12 min mark
    expect(w.submits).toHaveLength(0)
    await w.clock.advance(5 * MIN)
    expect(w.submits).toHaveLength(1)
  })
})

// ---- quiet rule (session-post): idle an hour with unfinished work -> one prompt asking the session to tell the owner ----
const POSTF = 'C:/Users/zjhre/.claude/state/session-post'
const quietReady = (over: Partial<QuietState> = {}): QuietState => ({
  now: T0, off: false, record: rec(['open']), mainRunning: false, ownerAt: T0 - QUIET_MS - 1, quietMs: QUIET_MS,
  lastPostAt: 0, lastQuiet: 0, draft: '', ...over,
})

describe('quietDecide: every must-be-true and every skip reason', () => {
  test('idle an hour with an open item -> quiet; exactly at the threshold counts, one ms short does not', () => {
    expect(quietDecide(quietReady())).toEqual({ wake: true, reason: 'quiet' })
    expect(quietDecide(quietReady({ ownerAt: T0 - QUIET_MS })).wake).toBe(true)
    expect(quietDecide(quietReady({ ownerAt: T0 - QUIET_MS + 1 }))).toEqual({ wake: false, reason: 'quiet-not-yet' })
  })
  const skips: Array<[string, Partial<QuietState>]> = [
    ['quiet-off', { off: true }],
    ['quiet-no-record', { record: undefined }],
    ['quiet-nothing-unfinished', { record: rec([]) }],
    ['quiet-nothing-unfinished', { record: rec(['done', 'done']) }],
    ['quiet-turn-running', { mainRunning: true }],
    ['quiet-not-yet', { ownerAt: T0 - 30 * MIN }],
    ['quiet-not-yet', { ownerAt: 0 }],
    ['quiet-posted-recently', { lastPostAt: T0 - 10 * MIN }],
    ['quiet-cooldown', { lastQuiet: T0 - QUIET_COOLDOWN_MS + 1 }],
    ['quiet-draft', { draft: 'half a thought' }],
  ]
  for (const [reason, over] of skips) {
    test(`skip: ${reason} ${JSON.stringify(over).slice(0, 50)}`, () => {
      expect(quietDecide(quietReady(over))).toEqual({ wake: false, reason })
    })
  }
  test('parked-only sessions DO get the quiet prompt (the owner may not know), unlike the work wake', () => {
    expect(quietDecide(quietReady({ record: rec(['zac']) })).wake).toBe(true)
    expect(decide(ready({ record: rec(['zac']) })).wake).toBe(false)
  })
  test('a post an hour or more ago does not hold the prompt; a post inside the hour does', () => {
    expect(quietDecide(quietReady({ lastPostAt: T0 - QUIET_MS - 5 * MIN })).wake).toBe(true)
    expect(quietDecide(quietReady({ lastPostAt: T0 - QUIET_MS + 1 })).reason).toBe('quiet-posted-recently')
    expect(quietDecide(quietReady({ ownerAt: T0 - 5 * MIN, lastPostAt: T0 - 2 * QUIET_MS })).reason).toBe('quiet-not-yet') // he typed 5 min ago: not a post reason
  })
  test('quietSince is the newer of his last prompt and the last post; never negative', () => {
    expect(quietSince(100, 50)).toBe(100)
    expect(quietSince(50, 100)).toBe(100)
    expect(quietSince(0, 0)).toBe(0)
  })
  test('isOwnerText: a typed prompt is him; empty text, the mod\'s own prompts and machine notices are not', () => {
    for (const t of ['keep going', '  hello', 'what is the status?']) expect(isOwnerText(t)).toBe(true)
    for (const t of ['', '   ', undefined, '[open-work-wake] You have been idle 9 min', '[session-post] You have been quiet 61 min', '<task-notification>x</task-notification>', '<system-reminder>y</system-reminder>', '[SYSTEM NOTIFICATION - NOT USER INPUT]']) expect(isOwnerText(t as string | undefined)).toBe(false)
  })
})

describe('quiet helpers', () => {
  test('quietMsFrom: env override in minutes, bad values keep the default', () => {
    expect(quietMsFrom('5')).toBe(5 * MIN)
    for (const bad of [undefined, '', 'x', '0', '-3']) expect(quietMsFrom(bad)).toBe(QUIET_MS)
  })
  test('parseLastPostAt: newest at, BOM, wrong version, garbage', () => {
    const j = (o: unknown) => JSON.stringify(o)
    expect(parseLastPostAt(j({ v: 1, posted: [{ at: '2026-12-30T10:00:00Z' }, { at: '2026-12-30T12:00:00Z' }, { at: 'bad' }] }))).toBe(Date.parse('2026-12-30T12:00:00Z'))
    expect(parseLastPostAt('\uFEFF' + j({ v: 1, posted: [{ at: '2026-12-30T10:00:00Z' }] }))).toBe(Date.parse('2026-12-30T10:00:00Z'))
    expect(parseLastPostAt(j({ v: 2, posted: [{ at: '2026-12-30T10:00:00Z' }] }))).toBe(0)
    for (const bad of [undefined, '', 'not json', j({ v: 1 })]) expect(parseLastPostAt(bad)).toBe(0)
  })
  test('buildQuietPrompt: names idle minutes, open and parked items, PushNotification and the mark command; capped', () => {
    const p = buildQuietPrompt(61, rec(['open', 'zac']))
    expect(p).toContain('[session-post] You have been quiet 61 min')
    expect(p).toContain('i1: item 1')
    expect(p).toContain('parked for Zac (i2: Zac decides)')
    expect(p).toContain('PushNotification')
    expect(p).toContain('session-post.mjs mark --event quiet --via PushNotification')
    // a push that did not go out is recorded as NOT delivered, with the ledger line he can see (review 2026-12-30 P2-2)
    expect(p).toContain('ledger.mjs add needs')
    expect(p).toContain('session-post.mjs mark --event quiet --via ledger-only')
    const many = rec(Array.from({ length: 40 }, () => 'open' as const))
    const capped = buildQuietPrompt(90, many)
    expect(capped.length).toBeLessThanOrEqual(PROMPT_MAX)
    // the cap trims the item list, never the instructions
    expect(capped).toContain('--via ledger-only')
    expect(capped).toContain('do not reply with a status')
  })
})

describe('quiet in the engine', () => {
  test('an hour of silence with an open item submits ONE quiet prompt; the next tick does not repeat it', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' } }) // the work wake is off: only the quiet rule can fire
    await start($)
    await endTurn($)
    await w.clock.advance(59 * MIN)
    expect(w.submits).toHaveLength(0)
    await w.clock.advance(2 * MIN)
    expect(w.submits).toHaveLength(1)
    expect(w.submits[0]).toContain('[session-post] You have been quiet')
    expect(w.log().filter(l => l.decision === 'quiet')).toHaveLength(1)
    await w.clock.advance(10 * MIN)
    expect(w.submits).toHaveLength(1)
  })

  test('a post recorded in state/session-post since going idle holds the quiet prompt', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' } })
    w.files.set(`${POSTF}/${SID}.json`, JSON.stringify({ v: 1, sid: SID, posted: [{ key: 'k', event: 'need', at: new Date(T0 + 20 * MIN).toISOString(), via: 'PushNotification' }] }))
    await start($)
    await endTurn($)
    await w.clock.advance(65 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('kill switch: env SESSION_POST=off', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off', SESSION_POST: 'off' } })
    await start($)
    await endTurn($)
    await w.clock.advance(65 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('kill switch: the state/session-post/_off file', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' } })
    w.files.set(`${POSTF}/_off`, 'x')
    await start($)
    await endTurn($)
    await w.clock.advance(65 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('a draft in the prompt box holds the quiet prompt', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' }, draft: 'typing' })
    await start($)
    await endTurn($)
    await w.clock.advance(65 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('a session with no unfinished work is never prompted', async ($, on) => {
    const w = world(on, rec(['done']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' } })
    await start($)
    await endTurn($)
    await w.clock.advance(65 * MIN)
    expect(w.submits).toHaveLength(0)
  })

  test('quiet and wake coexist: the work wake fires first at 8 min, the quiet prompt follows after an hour of silence', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8' } })
    await start($)
    await endTurn($)
    await w.clock.advance(9 * MIN)
    expect(w.submits).toHaveLength(1)
    expect(w.submits[0]).toContain('[open-work-wake]')
    await w.clock.advance(55 * MIN)
    expect(w.submits.some(s => s.includes('[session-post] You have been quiet'))).toBe(true)
  })
})

describe('quiet clock in the engine: wake turns that END must not reset it (2026-12-30 review, finding P1)', () => {
  // Drives minute by minute; whenever the mod submits a prompt, the session "runs" it: turn.start with that text, then turn.complete.
  async function drive(w: World, $: any, minutes: number, ownerAtMinute?: number) {
    let turn = 0
    let seen = w.submits.length
    for (let m = 1; m <= minutes; m++) {
      await w.clock.advance(MIN)
      if (ownerAtMinute === m) {
        await $.turn.start({ text: 'what is the status?', turnId: 'o' + m })
        await endTurn($, 'o' + m)
      }
      while (seen < w.submits.length) {
        const id = 'w' + ++turn
        await $.turn.start({ text: w.submits[seen], turnId: id })
        await endTurn($, id)
        seen++
      }
    }
  }
  const sessionPostEnv = { OPEN_WORK_WAKE_IDLE_MIN: '8' } // work wake ON, quiet rule ON (SESSION_POST unset)

  test('work wakes every ~15 min over 70 min of owner silence still produce the quiet prompt, once', async ($, on) => {
    const w = world(on, rec(['open']), { env: sessionPostEnv })
    await start($)
    await endTurn($)
    await drive(w, $, 70)
    expect(w.submits.filter(t => t.includes('[open-work-wake]')).length).toBeGreaterThanOrEqual(2) // the wake turns really did end and re-fire
    expect(w.submits.filter(t => t.includes('[session-post] You have been quiet'))).toHaveLength(1)
    expect(w.log().filter(l => l.decision === 'quiet')).toHaveLength(1)
  })

  test('the owner typing restarts the clock: 50 min of silence, a real prompt, then no quiet prompt until an hour after it', async ($, on) => {
    const w = world(on, rec(['open']), { env: sessionPostEnv })
    await start($)
    await endTurn($)
    await drive(w, $, 50)
    expect(w.submits.some(t => t.includes('[session-post]'))).toBe(false)
    await drive(w, $, 1, 1) // he types at minute 51
    await drive(w, $, 55) // minute 106: 55 min after he typed
    expect(w.submits.some(t => t.includes('[session-post]'))).toBe(false)
    await drive(w, $, 10) // minute 116: over an hour after he typed
    expect(w.submits.filter(t => t.includes('[session-post] You have been quiet'))).toHaveLength(1)
  })

  test('a machine notice or the mod\'s own prompt starting a turn does not restart the clock', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' } })
    await start($)
    await endTurn($)
    await w.clock.advance(50 * MIN)
    await $.turn.start({ text: '<task-notification><status>completed</status></task-notification>', turnId: 'n1' })
    await endTurn($, 'n1')
    await w.clock.advance(11 * MIN) // 61 min since the session started
    expect(w.submits.filter(t => t.includes('[session-post] You have been quiet'))).toHaveLength(1)
  })

  test('a post to him restarts the clock: quiet again only an hour after it (and past the 3 h per-prompt cooldown)', async ($, on) => {
    const w = world(on, rec(['open']), { env: { OPEN_WORK_WAKE_IDLE_MIN: '8', OPEN_WORK_WAKE: 'off' } })
    w.files.set(POSTF + '/' + SID + '.json', JSON.stringify({ v: 1, sid: SID, posted: [{ key: 'k', event: 'quiet', at: new Date(T0 + 30 * MIN).toISOString(), via: 'PushNotification' }] }))
    await start($)
    await endTurn($)
    await w.clock.advance(85 * MIN) // 85 min after start but only 55 after the post
    expect(w.submits).toHaveLength(0)
    await w.clock.advance(10 * MIN) // 65 min after the post
    expect(w.submits.filter(t => t.includes('[session-post] You have been quiet'))).toHaveLength(1)
  })
})
