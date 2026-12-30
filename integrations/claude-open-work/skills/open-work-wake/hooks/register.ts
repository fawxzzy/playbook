import type { Register } from 'claude-code'

// open-work-wake: wakes an IDLE session that still has open work.
//
// Why (2026-12-29, stall-fix spec): sessions end a turn "waiting" with items still open and nothing ever wakes them.
// The truth about open work lives in the session's own record, written by ~/.claude/scripts/open-work.mjs:
//   ~/.claude/state/open-work/<sessionId>.json = { v:1, sid, project, doneMeans, items:[{id,text,state:'open'|'zac'|'done',...}], updated }
// This mod only READS that record (and the kill-switch file). Its one write is the decision log state/open-work-wake.log.
//
// Flow: a tick every 60 s (clock.every) and one 1.5 s after each main turn end -> tick():
//   decide() (pure, exported, tested) says wake only when ALL hold: the record (looked up by the CURRENT session id, re-read
//   every tick, so /clear's new id is followed) has an item in state 'open'; no main turn is running and the main loop has been
//   idle >= IDLE_MS; no busy subagent; the prompt draft is empty; 15 min since the last wake; fewer than 3 wakes in the rolling
//   hour; no kill switch (env OPEN_WORK_WAKE=off or the file state/open-work/_off).
//   Items in state 'zac' (parked for Zac) never wake. Then ONE prompt is submitted with $.prompt.submit.
// Per-session state lives in module variables: one process = one session, so they survive /clear (same process) and are rebuilt
// from the log after a reload. Nothing is shared between sessions except the log file.

const HOME = 'C:/Users/zjhre/.claude'
const DIR = `${HOME}/state/open-work`
const OFF_FILE = `${DIR}/_off`
const NOW_DIR = `${HOME}/state/now`
const LOG = `${HOME}/state/open-work-wake.log`

export const IDLE_MS = 8 * 60_000 // main loop idle this long before a wake (env OPEN_WORK_WAKE_IDLE_MIN overrides, used by tests)
export const COOLDOWN_MS = 15 * 60_000 // between wakes in one session
export const MAX_WAKES_PER_HOUR = 3 // rolling hour
// Background work the Stop hook recorded in state/now/<sid>.json (non-keep items only; keep:true = kept on purpose, ignored):
// a running subagent/workflow/agent blocks the wake until the main loop has been idle AGENT_BLOCK_MS; running work of any other
// type (shell, monitor, task) only raises the idle threshold from IDLE_MS to SHELL_IDLE_MS (a shell wait normally wakes the
// session by itself, but the 2026-12-29 07:35 Mazer stall proved a shell can be dead and silent). Both are offsets from the
// base threshold, so OPEN_WORK_WAKE_IDLE_MIN (tests) shifts them together; with the default 8 min they are exactly 90 and 25.
export const AGENT_BLOCK_MS = 90 * 60_000
export const SHELL_IDLE_MS = 25 * 60_000
export const AGENT_TYPES = new Set(['subagent', 'workflow', 'agent'])
export const TICK_MS = 60_000
export const AFTER_TURN_MS = 1500
export const SKIP_LOG_MS = 10 * 60_000 // one skip line per reason per this long
export const QUIET_SKIP_LOG_MS = 60 * 60_000 // expected, boring reasons (nothing open, just idle...) at most hourly
export const PROMPT_MAX = 900
export const LOG_LINES = 500

// ---- quiet rule (session-post, Zac 2026-12-30): a session that has not heard from the owner, nor posted to him, this long with unfinished work must tell him ----
// This file holds the ONE copy of the rule (quietDecide); scripts/session-post-lib.cjs only shares the number, a drift test in scripts/tests/session-post.test.mjs keeps them equal.
export const QUIET_MS = 60 * 60_000 // no owner prompt and no post for this long, with open or parked items -> one prompt (env SESSION_POST_QUIET_MIN overrides, used by tests)
export const QUIET_COOLDOWN_MS = 3 * 3_600_000 // at most one quiet prompt per session per this long
const POST_DIR = `${HOME}/state/session-post`

export type ItemState = 'open' | 'zac' | 'done'
export type Item = { id: string; text: string; state: ItemState; need?: string; since?: string; doneAt?: string }
export type OpenWorkRecord = { v: 1; sid: string; project?: string; doneMeans?: string; items: Item[]; updated?: string }

// A subagent that is running, not started yet, or 'waiting' still works (same definition as auto-rotate's BUSY).
export const BUSY = new Set(['running', 'pending', 'waiting'])

/** Parse the record file text. undefined = missing, unreadable, wrong version or no items array. */
export function parseRecord(text: string | undefined): OpenWorkRecord | undefined {
  if (typeof text !== 'string') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) // a PowerShell-written file may carry a BOM
  } catch {
    return undefined
  }
  const r = raw as Partial<OpenWorkRecord> | null
  if (!r || typeof r !== 'object' || r.v !== 1 || !Array.isArray(r.items)) return undefined
  const items: Item[] = []
  for (const it of r.items as unknown[]) {
    const i = it as Partial<Item> | null
    if (!i || typeof i !== 'object' || typeof i.id !== 'string' || i.id === '') continue
    if (i.state !== 'open' && i.state !== 'zac' && i.state !== 'done') continue
    items.push({ id: i.id, text: typeof i.text === 'string' ? i.text : '', state: i.state, need: i.need, since: i.since, doneAt: i.doneAt })
  }
  return { v: 1, sid: typeof r.sid === 'string' ? r.sid : '', project: r.project, doneMeans: r.doneMeans, items, updated: r.updated }
}

/** state/now/<sid>.json -> counts of running, non-keep items: agents (subagent/workflow/agent) and other (shell, monitor, task...). */
export function parseNow(text: string | undefined): { agents: number; other: number } {
  const none = { agents: 0, other: 0 }
  if (typeof text !== 'string') return none
  try {
    const raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as { running?: unknown }
    if (!raw || !Array.isArray(raw.running)) return none
    let agents = 0
    let other = 0
    for (const it of raw.running as unknown[]) {
      const r = it as { type?: unknown; keep?: unknown } | null
      if (!r || typeof r !== 'object' || r.keep === true) continue
      if (typeof r.type === 'string' && AGENT_TYPES.has(r.type)) agents++
      else other++
    }
    return { agents, other }
  } catch {
    return none
  }
}

export const openItems =(rec: OpenWorkRecord | undefined): Item[] => (rec ? rec.items.filter(i => i.state === 'open') : [])
export const parkedItems = (rec: OpenWorkRecord | undefined): Item[] => (rec ? rec.items.filter(i => i.state === 'zac') : [])

/** OPEN_WORK_WAKE_IDLE_MIN (minutes, may be fractional) -> ms; anything not a positive number keeps the default. */
export function idleMsFrom(env: string | undefined): number {
  const n = Number(env)
  return env !== undefined && env.trim() !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 60_000) : IDLE_MS
}

export type DecideState = {
  now: number // ms epoch ($.clock.now())
  off: boolean // env OPEN_WORK_WAKE=off or the _off file
  record: OpenWorkRecord | undefined // this session's record, by the CURRENT session id
  mainRunning: boolean // a main-loop turn is running now
  idleSince: number // when the main loop last became idle
  idleMs: number // threshold
  busyAgents: number // live $.agent.list(): running, pending or waiting (auto-rotate's definition); always blocks
  nowAgents: number // state/now: running non-keep subagent/workflow/agent; blocks until idle >= AGENT_BLOCK_MS
  nowOther: number // state/now: running non-keep shell/monitor/task; raises the idle threshold to SHELL_IDLE_MS
  draft: string
  lastWake: number // 0 = never
  wakes: readonly number[] // wake times in this session (rolling hour is computed here)
}

export type Decision = { wake: boolean; reason: string }

/** Pure: should this session be woken now? Reasons are fixed strings; the first failing gate names the skip. */
export function decide(s: DecideState): Decision {
  if (s.off) return { wake: false, reason: 'off' }
  if (!s.record) return { wake: false, reason: 'no-record' }
  if (openItems(s.record).length === 0) return { wake: false, reason: parkedItems(s.record).length > 0 ? 'only-parked' : 'no-open-items' }
  if (s.mainRunning) return { wake: false, reason: 'turn-running' }
  if (s.idleSince <= 0 || s.now - s.idleSince < s.idleMs) return { wake: false, reason: 'idle-too-short' }
  const idle = s.now - s.idleSince
  if (s.nowAgents > 0 && idle < s.idleMs + (AGENT_BLOCK_MS - IDLE_MS)) return { wake: false, reason: 'busy-agents-now' }
  if (s.nowOther > 0 && idle < s.idleMs + (SHELL_IDLE_MS - IDLE_MS)) return { wake: false, reason: 'background-running' }
  if (s.busyAgents > 0) return { wake: false, reason: 'busy-agents' }
  if (s.draft.trim() !== '') return { wake: false, reason: 'draft' }
  if (s.lastWake > 0 && s.now - s.lastWake < COOLDOWN_MS) return { wake: false, reason: 'cooldown' }
  if (s.wakes.filter(t => s.now - t < 3_600_000).length >= MAX_WAKES_PER_HOUR) return { wake: false, reason: 'hourly-cap' }
  return { wake: true, reason: 'woke' }
}

const oneLine = (t: string, max: number) => {
  const s = t.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, Math.max(0, max - 3))}...` : s
}

/** The resume prompt: one paragraph + the item list, never over PROMPT_MAX characters. */
export function buildPrompt(idleMin: number, items: readonly Item[]): string {
  const head = `[open-work-wake] You have been idle ${idleMin} min and these items are still open: `
  const tail = '. Continue them now; do not report status. Finish each and run `node ~/.claude/scripts/open-work.mjs done <id> --evidence "<what proves it>"`, or if it truly needs Zac run `node ~/.claude/scripts/open-work.mjs park <id> --need "<exact thing>"`.'
  const room = PROMPT_MAX - head.length - tail.length - 24 // 24: slack for the "(+N more)" note
  const per = Math.max(30, Math.min(160, Math.floor(room / Math.max(1, items.length)) - 8))
  const parts: string[] = []
  let used = 0
  for (const it of items) {
    const p = `${it.id}: ${oneLine(it.text, per)}`
    if (used + p.length + 2 > room) break
    parts.push(p)
    used += p.length + 2
  }
  const more = items.length - parts.length
  const list = parts.join('; ') + (more > 0 ? ` (+${more} more)` : '')
  return `${head}${list}${tail}`
}

export type QuietState = {
  now: number
  off: boolean // env SESSION_POST=off or state/session-post/_off
  record: OpenWorkRecord | undefined
  mainRunning: boolean
  ownerAt: number // when the OWNER last typed a real prompt, or this session/mod started (0 = not known yet). Turns the mod itself starts (work wake, quiet prompt) and machine notices never move it.
  quietMs: number
  lastPostAt: number // newest posted[].at in state/session-post/<sid>.json (0 = none)
  lastQuiet: number // the last quiet prompt this process submitted (0 = never)
  draft: string
}

// Text that starts a main turn WITHOUT the owner typing it: the mod's own prompts and machine notices. Anything else counts as the owner (an unknown
// text delays the quiet prompt a little; counting a machine text as the owner would be the 2026-12-30 review's churn bug, so the list is explicit).
const MACHINE_TEXT = /^\s*(?:\[open-work-wake\]|\[session-post\]|<task-notification|<system-reminder|\[SYSTEM NOTIFICATION)/i

/** Pure: did the owner type this? "" (a continuation) and the mod's own / machine texts are not him. */
export function isOwnerText(text: string | undefined): boolean {
  const t = (text ?? '').trim()
  return t !== '' && !MACHINE_TEXT.test(t)
}

/** Pure: the quiet clock starts at the owner's last prompt or the last post to him, whichever is newer. NOT at the end of every turn (a wake turn would reset it forever). */
export function quietSince(ownerAt: number, lastPostAt: number): number {
  return Math.max(ownerAt, lastPostAt, 0)
}

/** Pure: has this session gone an hour without the owner typing or being posted to, with work unfinished? Reasons are fixed strings. */
export function quietDecide(s: QuietState): Decision {
  if (s.off) return { wake: false, reason: 'quiet-off' }
  if (!s.record) return { wake: false, reason: 'quiet-no-record' }
  if (openItems(s.record).length + parkedItems(s.record).length === 0) return { wake: false, reason: 'quiet-nothing-unfinished' }
  if (s.mainRunning) return { wake: false, reason: 'quiet-turn-running' }
  const since = quietSince(s.ownerAt, s.lastPostAt)
  if (since <= 0 || s.now - since < s.quietMs) return { wake: false, reason: s.lastPostAt > 0 && s.lastPostAt >= s.ownerAt ? 'quiet-posted-recently' : 'quiet-not-yet' }
  if (s.lastQuiet > 0 && s.now - s.lastQuiet < QUIET_COOLDOWN_MS) return { wake: false, reason: 'quiet-cooldown' }
  if (s.draft.trim() !== '') return { wake: false, reason: 'quiet-draft' }
  return { wake: true, reason: 'quiet' }
}

export function quietMsFrom(env: string | undefined): number {
  const n = env === undefined ? NaN : Number(env)
  return env !== undefined && env.trim() !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 60_000) : QUIET_MS
}

/** Newest `posted[].at` in a session-post state file, ms epoch; 0 when missing, unreadable or empty. */
export function parseLastPostAt(text: string | undefined): number {
  if (!text) return 0
  try {
    const j = JSON.parse(text.replace(/^﻿/, ''))
    const rows: unknown[] = j && j.v === 1 && Array.isArray(j.posted) ? j.posted : []
    return rows.reduce<number>((m, r) => {
      const t = r && typeof (r as { at?: unknown }).at === 'string' ? Date.parse((r as { at: string }).at) : NaN
      return Number.isFinite(t) && t > m ? t : m
    }, 0)
  } catch {
    return 0
  }
}

export function buildQuietPrompt(idleMin: number, rec: OpenWorkRecord): string {
  const open = openItems(rec).map(i => `${i.id}: ${oneLine(i.text, 60)}`)
  const parked = parkedItems(rec).map(i => `${i.id}: ${oneLine(i.need || i.text, 60)}`)
  const bits = [open.length ? `${open.length} open (${open.join('; ')})` : '', parked.length ? `${parked.length} parked for Zac (${parked.join('; ')})` : ''].filter(Boolean).join(', ')
  // The instructions are the part that must survive the cap: trim the item list, never the tail.
  const head = `[session-post] You have been quiet ${idleMin} min with work unfinished: `
  const tail = `. Zac does not know where this stands. Call PushNotification ONCE (load it with ToolSearch "select:PushNotification" if needed; one line under 200 characters leading with what he must do, else what you are doing and what you wait on), then record it: if it went out, run \`node ~/.claude/scripts/session-post.mjs mark --event quiet --via PushNotification\`; if it says not sent or disabled, or the tool is missing, run \`node ~/.claude/scripts/ledger.mjs add needs "<the line>"\` and then \`node ~/.claude/scripts/session-post.mjs mark --event quiet --via ledger-only\` (recorded as not delivered). Then keep working the open items; do not reply with a status.`
  const room = Math.max(40, PROMPT_MAX - head.length - tail.length)
  const list = bits.length > room ? bits.slice(0, room - 1) + '…' : bits
  return head + list + tail
}

// ---- module state (one process = one session) ----
let mainTurn = '' // running main turn id ('' = idle)
let idleSince = 0 // when the main loop last became idle (0 = not known yet; set at session.start / first tick)
let ownerAt = 0 // when the owner last typed a real prompt (or the session/mod started); the QUIET clock, never moved by a wake turn
let lastWake = 0
let lastQuiet = 0
let wakes: number[] = []
let timer: { cancel: () => void } | undefined
let ticking = false
const skipAt = new Map<string, number>() // reason -> last time a skip line was written

export function resetState(): void {
  mainTurn = ''
  idleSince = 0
  ownerAt = 0
  lastWake = 0
  lastQuiet = 0
  wakes = []
  timer?.cancel()
  timer = undefined
  ticking = false
  skipAt.clear()
  logChain = Promise.resolve()
}

// log(): read-modify-write of the last LOG_LINES lines, serialized inside this process (other sessions share the file).
let logChain: Promise<void> = Promise.resolve()
function log($: any, entry: Record<string, unknown>): Promise<void> {
  const run = async (): Promise<void> => {
    try {
      const old = ((await $.fs.read(LOG).catch(() => '')) as string).split('\n').filter(Boolean)
      const next = [...old, JSON.stringify({ at: new Date(Number(await $.clock.now())).toISOString(), ...entry })].slice(-LOG_LINES)
      await $.fs.write(LOG, next.join('\n') + '\n')
    } catch {
      /* logging never breaks a turn */
    }
  }
  logChain = logChain.then(run, run)
  return logChain
}

const QUIET = new Set(['background-running', 'busy-agents-now', 'off', 'no-record', 'no-open-items', 'only-parked', 'turn-running', 'idle-too-short'])

async function logSkip($: any, sid: string, reason: string, now: number, extra: Record<string, unknown> = {}): Promise<void> {
  const gap = QUIET.has(reason) ? QUIET_SKIP_LOG_MS : SKIP_LOG_MS
  const prev = skipAt.get(reason)
  if (prev !== undefined && now - prev < gap) return
  skipAt.set(reason, now)
  await log($, { decision: `skipped:${reason}`, sid: sid.slice(0, 8), ...extra })
}

async function readRecord($: any, sid: string): Promise<OpenWorkRecord | undefined> {
  try {
    return parseRecord((await $.fs.read(`${DIR}/${sid}.json`)) as string)
  } catch {
    return undefined // no record yet: a session with nothing tracked is never woken
  }
}

async function isOff($: any): Promise<boolean> {
  const v = await $.env.get('OPEN_WORK_WAKE')
  if (typeof v === 'string' && v.trim().toLowerCase() === 'off') return true
  return Boolean(await $.fs.exists(OFF_FILE).catch(() => false))
}

async function quietOff($: any): Promise<boolean> {
  const v = await $.env.get('SESSION_POST')
  if (typeof v === 'string' && ['off', '0', 'false'].includes(v.trim().toLowerCase())) return true
  return Boolean(await $.fs.exists(`${POST_DIR}/_off`).catch(() => false))
}

/** The quiet prompt: true when one was submitted this tick (the tick then stops; the wake rule runs on the next one). */
async function maybeQuiet($: any, sid: string, base: DecideState, now: number): Promise<boolean> {
  if (!base.record) return false
  const s: QuietState = {
    now, off: await quietOff($), record: base.record, mainRunning: base.mainRunning, ownerAt,
    quietMs: quietMsFrom(await $.env.get('SESSION_POST_QUIET_MIN')),
    lastPostAt: parseLastPostAt((await $.fs.read(`${POST_DIR}/${sid}.json`).catch(() => undefined)) as string | undefined),
    lastQuiet, draft: '',
  }
  if (!quietDecide(s).wake) return false
  const draft = ((await $.prompt.read().catch(() => ({ text: '' }))) as { text: string }).text ?? ''
  if (!quietDecide({ ...s, draft, mainRunning: mainTurn !== '' }).wake) return false
  const idleMin = Math.floor((now - quietSince(s.ownerAt, s.lastPostAt)) / 60_000) // minutes since he last typed or was posted to
  lastQuiet = now
  await log($, { decision: 'quiet', sid: sid.slice(0, 8), idleMin, open: openItems(base.record).map(i => i.id), parked: parkedItems(base.record).map(i => i.id) })
  await $.prompt.submit({ text: buildQuietPrompt(idleMin, base.record) })
  return true
}

export async function tick($: any, why: string): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    const now = Number(await $.clock.now())
    if (idleSince === 0) idleSince = now // a reload/late start: count idle from here, never from a guess
    if (ownerAt === 0) ownerAt = now // same for the quiet clock
    const sid = String(await $.session.id()) // re-read every tick: /clear changes it
    const now0 = parseNow(await $.fs.read(`${NOW_DIR}/${sid}.json`).catch(() => undefined))
    const base: DecideState = {
      now,
      off: await isOff($),
      record: await readRecord($, sid),
      mainRunning: mainTurn !== '',
      idleSince,
      idleMs: idleMsFrom(await $.env.get('OPEN_WORK_WAKE_IDLE_MIN')),
      busyAgents: 0,
      nowAgents: now0.agents,
      nowOther: now0.other,
      draft: '',
      lastWake,
      wakes,
    }
    if (await maybeQuiet($, sid, base, now)) return
    const cheap = decide(base)
    if (!cheap.wake && !['busy-agents', 'draft'].includes(cheap.reason)) return void (await logSkip($, sid, cheap.reason, now, { why }))
    // Everything cheap passed: now look at the expensive/live gates.
    const listed = ((await $.agent.list().catch(() => [])) as Array<{ status: string }>).filter(a => BUSY.has(a.status))
    const draft = ((await $.prompt.read().catch(() => ({ text: '' }))) as { text: string }).text ?? ''
    const d = decide({ ...base, busyAgents: listed.length, draft, mainRunning: mainTurn !== '' })
    if (!d.wake) return void (await logSkip($, sid, d.reason, now, { why, busy: listed.length }))
    const items = openItems(base.record)
    const idleMin = Math.floor((now - idleSince) / 60_000)
    const text = buildPrompt(idleMin, items)
    lastWake = now
    wakes = [...wakes.filter(t => now - t < 3_600_000), now]
    await log($, { decision: 'woke', sid: sid.slice(0, 8), why, idleMin, nowAgents: base.nowAgents, nowOther: base.nowOther, items: items.map(i => i.id), chars: text.length })
    await $.prompt.submit({ text })
  } catch (err) {
    await log($, { decision: 'error', error: String(err).slice(0, 160) })
  } finally {
    ticking = false
  }
}

function ensureTimer($: any): void {
  if (timer) return
  timer = $.clock.every(TICK_MS, () => void tick($, 'clock').catch(() => {}))
}

// After a reload the in-memory wake history is gone: rebuild this session's from the log so cooldown and the hourly cap hold.
async function rebuildWakes($: any): Promise<void> {
  try {
    const sid = String(await $.session.id()).slice(0, 8)
    const text = (await $.fs.read(LOG).catch(() => '')) as string
    const mine: number[] = []
    for (const line of text.split('\n')) {
      if (!line.includes('"decision":"woke"')) continue
      try {
        const o = JSON.parse(line) as { at?: string; sid?: string }
        const t = Date.parse(o.at ?? '')
        if (o.sid === sid && Number.isFinite(t)) mine.push(t)
      } catch {
        /* skip a torn line */
      }
    }
    if (mine.length > 0) {
      wakes = [...new Set([...wakes, ...mine])].sort((a, b) => a - b)
      lastWake = Math.max(lastWake, wakes[wakes.length - 1])
    }
  } catch {
    /* no log yet */
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    idleSince = Number(await $.clock.now())
    ownerAt = idleSince
    ensureTimer($)
    await rebuildWakes($)
    // load marker: a `loaded` line in the log proves this mod's code ran in this session (read it with: tail state/open-work-wake.log)
    await log($, { decision: 'loaded', sid: String(await $.session.id()).slice(0, 8), idleMin: idleMsFrom(await $.env.get('OPEN_WORK_WAKE_IDLE_MIN')) / 60_000, interactive: e.isInteractive })
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      mainTurn = e.turnId // the main loop is busy; a subagent's turn does not count
      if (isOwnerText(e.text)) ownerAt = Number(await $.clock.now()) // only a real prompt restarts the quiet clock; our own wake/quiet prompts and machine notices do not
    }
    ensureTimer($)
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if ((e as { agentId?: string }).agentId === undefined) {
      mainTurn = ''
      void (async () => {
        idleSince = Number(await $.clock.now()) // idle starts at the end of EVERY main turn (answer, interrupt, error)
        $.clock.after(AFTER_TURN_MS, () => void tick($, 'turn.complete').catch(() => {}))
      })().catch(() => {})
    }
    ensureTimer($)
    return next(e)
  })
}
