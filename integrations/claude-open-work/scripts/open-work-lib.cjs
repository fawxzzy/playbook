// open-work-lib.cjs: shared core of the anti-stall rule (Zac 2026-12-29, "Fix the stalling").
//
// Root cause it closes (forensics 2026-12-29, Playbook / Mazer / Job sessions): a turn may end with work left because
//   1. the Stop gate never knew what work was left (it judged only the reply text),
//   2. nothing owned the wake once the last helper handed back,
//   3. a handoff could carry no plan (Intent MISSING), so the next context had nothing to resume.
// An open-work RECORD per session is the one place that says what is still open. The Stop gate (hooks/open-work-gate.cjs)
// refuses to end a turn while an item is open and nothing runs or will wake the session; the wake mod
// (skills/open-work-wake) resumes an idle session; SessionStart (hooks/open-work-start.cjs) carries the record over /clear;
// handoff.js writes the record into the handoff so Intent is never MISSING.
//
// Record: <home>/state/open-work/<session id>.json
//   { v:1, sid, project, cwd, doneMeans, seedKey, items:[{id,text,state:"open"|"zac"|"done",need?,evidence?,since,doneAt?}],
//     gate:{hash,n,at,helperSince}, adoptedFrom?, updated }
// Pure functions + small file IO; never throws to the caller of decide(); IO helpers return null/[] on any error.
// Test hook: env OPEN_WORK_HOME replaces ~/.claude.
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const WAKE_WINDOW_MS = 30 * 60_000;     // a scheduled wake counts only if it fires within this long
const MAX_BLOCKS = 2;                    // blocks per unchanged item set before the gate lets go (the wake mod then owns it)
const BLOCK_EPISODE_MS = 30 * 60_000;    // a stall episode ends after this long without a block
const HELPER_MAX_MS = 90 * 60_000;       // a subagent/workflow may justify an unchanged open set for this long, then the gate asks again
const SHELL_HELPER_MAX_MS = 30 * 60_000; // a plain shell/monitor only 30 min: the Mazer 07:35 stall "waited on" shells that never woke it
const SEED_TAIL_BYTES = 600_000;
const MAX_ITEMS = 12;

const home = () => process.env.OPEN_WORK_HOME || path.join(os.homedir(), ".claude");
const dirOf = () => path.join(home(), "state", "open-work");
const safeSid = (s) => String(s || "").replace(/[^A-Za-z0-9_-]/g, "");
const fileOf = (sid) => path.join(dirOf(), safeSid(sid) + ".json");
const now = () => Date.now();
const iso = (t = now()) => new Date(t).toISOString();
const clip = (s, n) => { const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const sha = (s) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 12);

function switchedOff() {
  if (/^(?:off|0|false)$/i.test(String(process.env.OPEN_WORK_GATE || ""))) return true;
  try { return fs.existsSync(path.join(dirOf(), "_off")); } catch { return false; }
}

function load(sid) {
  try {
    const r = JSON.parse(fs.readFileSync(fileOf(sid), "utf8").replace(/^﻿/, ""));
    return r && r.v === 1 && Array.isArray(r.items) ? r : null;
  } catch { return null; }
}
function save(rec) {
  fs.mkdirSync(dirOf(), { recursive: true });
  rec.updated = iso();
  const f = fileOf(rec.sid), tmp = f + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 1));
  fs.renameSync(tmp, f);
  return rec;
}
function listRecords() {
  try {
    return fs.readdirSync(dirOf()).filter((n) => n.endsWith(".json")).map((n) => load(n.slice(0, -5))).filter(Boolean);
  } catch { return []; }
}
/** Delete records untouched for 14 days (best effort; called from the start hook). */
function prune(maxAgeMs = 14 * 86400000) {
  try {
    for (const n of fs.readdirSync(dirOf())) {
      const p = path.join(dirOf(), n);
      try { if (n.endsWith(".json") && now() - fs.statSync(p).mtimeMs > maxAgeMs) fs.unlinkSync(p); } catch { /* skip */ }
    }
  } catch { /* none */ }
}

const openItems = (rec) => (rec && rec.items ? rec.items.filter((i) => i.state === "open") : []);
const zacItems = (rec) => (rec && rec.items ? rec.items.filter((i) => i.state === "zac") : []);
const hashOpen = (rec) => sha(openItems(rec).map((i) => i.id + ":" + i.text).join("|"));
const nextId = (rec) => "i" + (1 + Math.max(0, ...rec.items.map((i) => Number(String(i.id).slice(1)) || 0)));

function newRecord(sid, { project = "", cwd = "", doneMeans = "", items = [], seedKey = "" } = {}) {
  const rec = { v: 1, sid: safeSid(sid), project: clip(project, 40), cwd, doneMeans: clip(doneMeans, 600), seedKey, items: [], gate: { hash: "", n: 0, at: 0, helperSince: 0 }, updated: iso() };
  for (const t of items.slice(0, MAX_ITEMS)) rec.items.push({ id: nextId(rec), text: clip(t, 240), state: "open", since: iso() });
  return rec;
}

const EVIDENCE_BAD = /^(?:done|ok|okay|yes|finished|complete[d]?|fixed|merged|n\/?a|none|checked)\.?$/i;
function evidenceError(ev) {
  const t = String(ev || "").trim();
  if (t.length < 12 || EVIDENCE_BAD.test(t)) return "evidence must say what proves it (a PR number and state, a command result, a file path), at least 12 characters; not just 'done'.";
  return "";
}

// ---- seed: the "Understood: ... | Done means: ..." contract line --------------------------------------------------------------
const CONTRACT_RE = /Understood:\s*(.+?)\s*\|\s*Done means:\s*(.+)/i;
function splitDoneMeans(text) {
  const parts = String(text).split(/;\s+|\s+;\s*|\n+/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts.slice(0, MAX_ITEMS) : [String(text).trim()];
}
/** Latest contract line in the last ~600 KB of a transcript jsonl: {understood, doneMeans} or null. */
function contractFromTranscript(file) {
  try {
    if (!file) return null;
    const st = fs.statSync(file);
    const fd = fs.openSync(file, "r");
    const len = Math.min(st.size, SEED_TAIL_BYTES), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    const lines = buf.toString("utf8").split("\n");
    if (st.size > len) lines.shift();
    let hit = null;
    for (const ln of lines) {
      if (!ln.includes("Understood")) continue;
      let o; try { o = JSON.parse(ln); } catch { continue; }
      const c = o && o.message && o.message.content;
      if (!(o.type === "assistant" || (o.message && o.message.role === "assistant")) || !Array.isArray(c)) continue;
      for (const b of c) {
        if (!b || b.type !== "text") continue;
        const m = CONTRACT_RE.exec(String(b.text || ""));
        if (m) hit = { understood: clip(m[1], 300), doneMeans: clip(m[2].split("\n")[0], 600) };
      }
    }
    return hit;
  } catch { return null; }
}
/** Make sure the record exists and mirrors the newest contract line of this transcript. Returns the record or null. */
function ensureRecord(input) {
  const sid = safeSid(input.session_id);
  if (!sid) return null;
  let rec = load(sid);
  const c = contractFromTranscript(input.transcript_path);
  if (c) {
    const key = sha(c.understood + "|" + c.doneMeans);
    if (!rec || (rec.seedKey !== key && !rec.items.some((i) => i.state === "open"))) {
      // no record, or a NEW contract after every old item was closed or parked: start a fresh record (parked items stay visible)
      const prevGate = rec && rec.gate, kept = rec ? rec.items.filter((i) => i.state === "zac") : [];
      rec = newRecord(sid, { project: rec ? rec.project : projectOf(input.cwd), cwd: input.cwd || "", doneMeans: c.doneMeans, items: splitDoneMeans(c.doneMeans), seedKey: key });
      for (const k of kept) rec.items.push({ ...k, id: nextId(rec) });
      if (prevGate) rec.gate = prevGate;
      save(rec);
    } else if (rec.seedKey !== key) {
      // a second contract while items are still open: add its items so the gate covers both, keep the old ones
      for (const t of splitDoneMeans(c.doneMeans)) if (rec.items.length < MAX_ITEMS) rec.items.push({ id: nextId(rec), text: clip(t, 240), state: "open", since: iso() });
      rec.doneMeans = clip(rec.doneMeans + " ; " + c.doneMeans, 600); rec.seedKey = key;
      save(rec);
    }
  }
  return rec;
}
function projectOf(cwd) { try { return path.basename(String(cwd || "").replace(/[\\/]+$/, "")) || ""; } catch { return ""; } }

// ---- wake sources ----------------------------------------------------------------------------------------------------------
function parseField(f, lo, hi) {
  const set = new Set();
  for (const part of String(f).split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) return null;
    let a = lo, b = hi;
    if (m[1] !== "*") { const r = m[1].split("-").map(Number); a = r[0]; b = r.length > 1 ? r[1] : (m[2] ? hi : r[0]); }
    const step = m[2] ? Number(m[2]) : 1;
    if (!(step >= 1) || a < lo || b > hi || a > b) return null;
    for (let v = a; v <= b; v += step) set.add(v);
  }
  return set;
}
/** Minutes (>=1) until a 5-field cron next matches in local time, looking at most `windowMin` ahead; null when none or unparsable. */
function minutesToCron(expr, from = now(), windowMin = 30) {
  const f = String(expr || "").trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [mi, ho, dom, mo, dow] = [parseField(f[0], 0, 59), parseField(f[1], 0, 23), parseField(f[2], 1, 31), parseField(f[3], 1, 12), parseField(f[4], 0, 7)];
  if (!mi || !ho || !dom || !mo || !dow) return null;
  if (dow.has(7)) dow.add(0);
  const domStar = /^\*/.test(f[2]), dowStar = /^\*/.test(f[4]);
  const t0 = new Date(from); t0.setSeconds(0, 0);
  for (let k = 1; k <= windowMin; k++) {
    const d = new Date(t0.getTime() + k * 60000);
    if (!mi.has(d.getMinutes()) || !ho.has(d.getHours()) || !mo.has(d.getMonth() + 1)) continue;
    const dm = dom.has(d.getDate()), dw = dow.has(d.getDay());
    if (domStar && dowStar ? true : domStar ? dw : dowStar ? dm : (dm || dw)) return k;
  }
  return null;
}
const TIME_KEYS = ["nextFireAt", "next_fire_at", "nextRunAt", "next_run_at", "nextRun", "next_run", "fireAt", "fire_at", "runAt", "run_at", "at"];
const CRON_KEYS = ["cron", "schedule", "expression", "cronExpression"];
const asMs = (v) => (typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : typeof v === "string" && v ? Date.parse(v) : NaN);
/** Smallest minutes-until-fire among session crons / scheduled wakeups that fire within the window; null if none. The shape of a
 *  session_crons row is not documented, so every known spelling is tried; unknown rows count as no wake (the gate then blocks). */
function wakeWithin(sessionCrons, from = now(), windowMs = WAKE_WINDOW_MS) {
  let best = null;
  for (const c of Array.isArray(sessionCrons) ? sessionCrons : []) {
    if (!c || typeof c !== "object") continue;
    let min = null;
    for (const k of TIME_KEYS) { const t = asMs(c[k]); if (Number.isFinite(t) && t > from - 60000) { min = Math.max(0, Math.round((t - from) / 60000)); break; } }
    if (min === null) for (const k of CRON_KEYS) { if (typeof c[k] === "string") { const m = minutesToCron(c[k], from, Math.round(windowMs / 60000)); if (m !== null) { min = m; break; } } }
    if (min !== null && min * 60000 <= windowMs && (best === null || min < best)) best = min;
  }
  return best;
}

// ---- helpers (real background work of this session) ------------------------------------------------------------------------
const DONE_RE = /^(?:complete|done|finish|fail|kill|stop|cancel|exit|error|success|timed?[ _-]?out)/i;
const KEEP_RE = /devserver|dev[- ]server|preview-link|tunnel|cloudflared|ngrok|\bvite\b|next dev|npm run (?:dev|start|preview)|\bserve\b|--watch\b|live updates for artifact/i;
function runningHelpers(input) {
  const out = [];
  for (const t of Array.isArray(input.background_tasks) ? input.background_tasks : []) {
    if (!t || typeof t !== "object") continue;
    if (t.status && DONE_RE.test(String(t.status))) continue;
    const type = String(t.type || "task");
    if (type !== "subagent" && KEEP_RE.test(`${t.command || ""} ${t.description || ""} ${t.name || ""}`)) continue; // kept on purpose: not work
    out.push({ type, what: clip(t.description || t.name || t.command || t.agent_type || t.id || "task", 80) });
  }
  return out;
}

// ---- the gate decision -------------------------------------------------------------------------------------------------------
/** decide(input, rec, t) -> { action:"allow"|"block", why, reason?, rec } ; mutates rec.gate (caller saves). */
function decide(input, rec, t = now()) {
  if (!rec) return { action: "allow", why: "no-record" };
  const open = openItems(rec);
  if (!open.length) return { action: "allow", why: zacItems(rec).length ? "parked-for-zac" : "all-done" };
  const g = rec.gate || (rec.gate = { hash: "", n: 0, at: 0, helperSince: 0 });
  const hash = hashOpen(rec);
  if (g.hash !== hash) { g.hash = hash; g.n = 0; g.at = 0; g.helperSince = 0; }
  const helpers = runningHelpers(input);
  if (helpers.length) {
    if (!g.helperSince) g.helperSince = t;
    const agentLike = helpers.some((h) => /^(?:subagent|workflow|local_workflow|agent|local_agent)$/i.test(h.type));
    if (t - g.helperSince < (agentLike ? HELPER_MAX_MS : SHELL_HELPER_MAX_MS)) return { action: "allow", why: "helper", detail: helpers.slice(0, 3).map((h) => h.type + ": " + h.what).join("; ") };
    // a helper has run that long with no item changing: do not trust it forever
  } else g.helperSince = 0;
  const wake = wakeWithin(input.session_crons, t);
  if (wake !== null) return { action: "allow", why: "wake", detail: `fires in ${wake} min` };
  if (g.n >= MAX_BLOCKS && t - g.at < BLOCK_EPISODE_MS) return { action: "allow", why: "gate-exhausted" };
  if (t - g.at >= BLOCK_EPISODE_MS) g.n = 0;
  g.n += 1; g.at = t;
  return { action: "block", why: helpers.length ? "helper-stale" : "stall", reason: reasonText(rec, open, helpers.length > 0, g.n) };
}
function reasonText(rec, open, helperStale, n) {
  const list = open.slice(0, 6).map((i) => `${i.id}: ${clip(i.text, 140)}`).join(" | ") + (open.length > 6 ? ` | (+${open.length - 6} more)` : "");
  return `OPEN WORK, do not end the turn: ${open.length} item(s) are still open and ${helperStale ? "the helper that was running has made no progress for too long (30 min shell, 90 min agent)" : "nothing is running and no wake is scheduled within 30 min"}, so nothing would ever resume this session. Open: ${list}. Do ONE of: (1) keep working: do the next open item now, no status reply; (2) an item is finished: node ~/.claude/scripts/open-work.mjs done <id> --evidence "<what proves it>"; (3) only Zac can do it: node ~/.claude/scripts/open-work.mjs park <id> --need "<exact thing Zac must do>" (waiting on a plan, queue or approval is NOT a Zac step); (4) you really wait on something external: start the helper (Agent / Monitor / background shell) or schedule a wake inside 30 min (ScheduleWakeup or CronCreate), then end with "Waiting on: <it>". Done means: ${clip(rec.doneMeans || "(not recorded)", 240)}. [hooks/open-work-gate.cjs, block ${n} of ${MAX_BLOCKS} for this item set; the wake mod resumes an idle session afterwards; kill switch OPEN_WORK_GATE=off]`;
}

// ---- carry over /clear ---------------------------------------------------------------------------------------------------------
/** Adopt the record of the context that was just cleared into the new session id. Match by CLAUDE_PID through handoff pending files
 *  (written by handoff.js with the old id8 + pid), else by the newest handoff written in the last 15 min. Returns the record or null. */
function adoptForNewSession(newSid, { pid = process.env.CLAUDE_PID || "", t = now() } = {}) {
  try {
    if (load(newSid)) return load(newSid);
    const hdir = path.join(home(), "handoffs");
    let id8 = "";
    const pend = fs.readdirSync(hdir).filter((n) => /^pending-.+\.json$/.test(n)).map((n) => { try { return { n, j: JSON.parse(fs.readFileSync(path.join(hdir, n), "utf8")) }; } catch { return null; } }).filter(Boolean);
    const mine = pend.filter((p) => pid && String(p.j.pid) === String(pid) && t - Number(p.j.at || 0) < 15 * 60000).sort((a, b) => Number(b.j.at) - Number(a.j.at))[0];
    if (mine) id8 = String(mine.j.sid || "").slice(0, 8);
    if (!id8) {
      const newest = fs.readdirSync(hdir).filter((n) => /--[0-9a-f]{8}\.md$/.test(n)).map((n) => ({ n, m: fs.statSync(path.join(hdir, n)).mtimeMs })).filter((x) => t - x.m < 15 * 60000).sort((a, b) => b.m - a.m)[0];
      if (newest) id8 = /--([0-9a-f]{8})\.md$/.exec(newest.n)[1];
    }
    if (!id8) return null;
    const old = listRecords().filter((r) => r.sid.startsWith(id8) && r.sid !== safeSid(newSid)).sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0];
    if (!old) return null;
    const rec = JSON.parse(JSON.stringify(old));
    rec.sid = safeSid(newSid); rec.adoptedFrom = old.sid; rec.gate = { hash: "", n: 0, at: 0, helperSince: 0 };
    return save(rec);
  } catch { return null; }
}

// ---- rendering ---------------------------------------------------------------------------------------------------------------------
function show(rec) {
  if (!rec) return "open-work: no record for this session (it is created from the `Understood: ... | Done means: ...` line, or `open-work.mjs begin`).";
  const done = rec.items.filter((i) => i.state === "done").length;
  const L = [`open-work ${String(rec.sid).slice(0, 8)}${rec.project ? " [" + rec.project + "]" : ""}: ${done}/${rec.items.length} done, ${openItems(rec).length} open, ${zacItems(rec).length} parked for Zac`];
  if (rec.doneMeans) L.push(`DONE MEANS: ${rec.doneMeans}`);
  for (const i of rec.items) L.push(`  [${i.state.padEnd(4)}] ${i.id} ${i.text}${i.need ? "  -- needs Zac: " + i.need : ""}${i.evidence ? "  -- " + i.evidence : ""}`);
  return L.join("\n");
}
/** Markdown lines for handoff.js: an "Intent" fallback and an "Open work" section. */
function handoffSections(sidPrefix) {
  try {
    const rec = listRecords().filter((r) => r.sid.startsWith(sidPrefix)).sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0];
    if (!rec || !rec.items.length) return null;
    const lines = rec.items.map((i) => `- [${i.state}] ${i.id} ${i.text}${i.need ? " (needs Zac: " + i.need + ")" : ""}${i.evidence ? " (proof: " + i.evidence + ")" : ""}`);
    return {
      intent: `## Intent / decisions / next\nFrom the open-work record (${rec.project || "session"}; the session's own Done means, not a guess):\nDONE MEANS: ${rec.doneMeans || "(not recorded)"}\nNext: do every [open] item below, in order; a merged PR or a finished helper is a step, not the end.\n${lines.join("\n")}\nClose items with: node ~/.claude/scripts/open-work.mjs done <id> --evidence "<proof>".`,
      section: `## Open work (record ${String(rec.sid).slice(0, 8)}; ${openItems(rec).length} open, ${zacItems(rec).length} parked for Zac)\n${lines.join("\n")}`,
      open: openItems(rec).length,
    };
  } catch { return null; }
}

module.exports = {
  WAKE_WINDOW_MS, MAX_BLOCKS, BLOCK_EPISODE_MS, HELPER_MAX_MS, SHELL_HELPER_MAX_MS,
  home, dirOf, safeSid, fileOf, switchedOff, load, save, listRecords, prune,
  openItems, zacItems, hashOpen, nextId, newRecord, evidenceError, CONTRACT_RE, splitDoneMeans, contractFromTranscript, ensureRecord, projectOf,
  minutesToCron, wakeWithin, runningHelpers, decide, reasonText, adoptForNewSession, show, handoffSections, clip, iso,
};
