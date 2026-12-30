// session-post-lib.cjs: shared core of the "sessions post to the owner" rule (Zac 2026-12-30).
//
// Root cause it closes (read of every channel, 2026-12-29/30): a session finished or needed the owner and said so only in its
// own transcript. Finance went live about 11 PM and Job finished at 4:33 PM with no word to him; the owner heard only when he
// asked. Nothing made "tell him" part of finishing, parking, or going quiet.
//
// Three events, one rule: the owner is told once per event through the PushNotification tool (a model tool, so a hook can only
// REQUIRE it and check the transcript for it; it cannot send it).
//   finish : the session's open-work record has items and none is open or parked (everything done).
//   need   : at least one item is parked for the owner (`open-work.mjs park`): the exact thing only he can do.
//   quiet  : the session has had no turn for QUIET_MS with unfinished work (decided by the wake mod, skills/open-work-wake,
//            using quietDue() below; the mod submits the prompt, this lib owns the rule and the state).
// The Stop hook (hooks/session-post-gate.cjs) blocks a final reply ONCE per event key when no post exists in the current turn.
// State: <home>/state/session-post/<session id>.json = { v:1, sid, posted:[{key,event,at,via}], blocked:{key:ts}, updated }.
// Decision log: <home>/state/session-post.jsonl. Needs the open-work package (hooks/open-work-lib.cjs): it owns the record.
// Pure functions + small file IO; never throws to the caller; test hook: env OPEN_WORK_HOME replaces ~/.claude.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const W = require("./open-work-lib.cjs");

const QUIET_MS = 60 * 60_000;            // a session with unfinished work and no turn for this long must post
const TAIL_BYTES = 700_000;              // transcript tail scanned for a post in the current turn
const KEEP_POSTED = 40;
const FINISH_FRESH_MS = 3 * 3600_000;    // a finish older than this is history, not news (no surprise block on an unrelated reply)
const BLOCK_TTL_MS = 6 * 3600_000;       // one block per event key; after this long the same key may block once more
const TOOL = "PushNotification";

const home = W.home;
const dirOf = () => path.join(home(), "state", "session-post");
const fileOf = (sid) => path.join(dirOf(), W.safeSid(sid) + ".json");
const logFile = () => path.join(home(), "state", "session-post.jsonl");
const now = () => Date.now();
const iso = (t = now()) => new Date(t).toISOString();
const sha = (s) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 10);
const clip = W.clip;

function switchedOff() {
  if (/^(?:off|0|false)$/i.test(String(process.env.SESSION_POST || ""))) return true;
  try { return fs.existsSync(path.join(dirOf(), "_off")); } catch { return false; }
}

function load(sid) {
  try {
    const r = JSON.parse(fs.readFileSync(fileOf(sid), "utf8").replace(/^﻿/, ""));
    return r && r.v === 1 ? { ...r, posted: Array.isArray(r.posted) ? r.posted : [], blocked: r.blocked && typeof r.blocked === "object" ? r.blocked : {} } : null;
  } catch { return null; }
}
const empty = (sid) => ({ v: 1, sid: W.safeSid(sid), posted: [], blocked: {}, updated: iso() });
function save(st) {
  fs.mkdirSync(dirOf(), { recursive: true });
  st.updated = iso();
  st.posted = st.posted.slice(-KEEP_POSTED);
  const f = fileOf(st.sid), tmp = f + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(st, null, 1));
  fs.renameSync(tmp, f);
  return st;
}
function log(row) {
  try { fs.mkdirSync(path.dirname(logFile()), { recursive: true }); fs.appendFileSync(logFile(), JSON.stringify({ at: iso(), ...row }) + "\n"); } catch { /* optional */ }
}

// ---- which events are due, from the open-work record ---------------------------------------------------------------------------
/** [{event, key, text}] for this record; text is a one-line suggested notification (under 200 chars, leads with what to act on). */
function eventsDue(rec, t = now()) {
  if (!rec || !Array.isArray(rec.items) || rec.items.length === 0) return [];
  const open = W.openItems(rec), parked = W.zacItems(rec);
  const done = rec.items.filter((i) => i.state === "done");
  const tag = rec.project || "session";
  const out = [];
  if (parked.length) {
    const key = "need:" + sha(parked.map((i) => i.id + ":" + (i.need || i.text)).join("|"));
    out.push({ event: "need", key, text: clip(`[${tag}] needs you: ${parked[0].need || parked[0].text}${parked.length > 1 ? ` (+${parked.length - 1} more)` : ""}`, 190) });
  }
  const last = done.map((i) => i.doneAt || "").sort().pop() || rec.updated || "";
  if (!open.length && !parked.length && done.length && t - (Date.parse(last) || 0) < FINISH_FRESH_MS) {
    const ev = done[done.length - 1].evidence || "";
    out.push({ event: "finish", key: "finish:" + sha(rec.seedKey + "|" + last), text: clip(`[${tag}] done, ${done.length} item${done.length > 1 ? "s" : ""}. ${ev}`, 190) });
  }
  return out;
}

// ---- is there a post in the current turn? --------------------------------------------------------------------------------------
const SYSTEMISH = /^\s*<(?:system-reminder|task-notification|local-command|command-name|command-message|user-prompt-submit-hook|bash-)/i;
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((b) => b && b.type === "text").map((b) => b.text || "").join("\n");
}
function isRealPrompt(o) {
  if (!o || o.type !== "user" || o.isMeta || o.isSidechain) return false;
  const c = o.message && o.message.content;
  if (Array.isArray(c) && c.some((b) => b && b.type === "tool_result")) return false;
  const t = textOf(c).trim();
  return t !== "" && !SYSTEMISH.test(t);
}
/** Transcript tail -> {found, at, scanned}. found = a PushNotification tool call after the last real prompt (or anywhere in the tail
 *  when no prompt is in the tail). */
function postInTurn(file) {
  try {
    if (!file) return { found: false, scanned: 0 };
    const st = fs.statSync(file);
    const len = Math.min(st.size, TAIL_BYTES), buf = Buffer.alloc(len);
    const fd = fs.openSync(file, "r");
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    const lines = buf.toString("utf8").split("\n");
    if (st.size > len) lines.shift();
    const objs = [];
    for (const ln of lines) { if (!ln) continue; try { objs.push(JSON.parse(ln)); } catch { /* torn line */ } }
    let from = 0;
    for (let i = objs.length - 1; i >= 0; i--) if (isRealPrompt(objs[i])) { from = i + 1; break; }
    for (let i = objs.length - 1; i >= from; i--) {
      const c = objs[i] && objs[i].message && objs[i].message.content;
      if (!Array.isArray(c)) continue;
      for (const b of c) if (b && b.type === "tool_use" && (b.name === TOOL || /session-post\.mjs["']?\s+mark\b/.test(String(b.input && b.input.command || "")))) return { found: true, at: objs[i].timestamp || "", scanned: objs.length };
    }
    return { found: false, scanned: objs.length };
  } catch { return { found: false, scanned: 0 }; }
}

// ---- the Stop decision ---------------------------------------------------------------------------------------------------------
/** input = Stop hook input; rec = open-work record; st = session-post state. Pure apart from reading the transcript tail.
 *  Returns {action:'allow'|'block', why, reason?, keys?, satisfied?:[keys]}. */
function decide(input, rec, st, t = now()) {
  const due = eventsDue(rec, t);
  if (!due.length) return { action: "allow", why: "nothing-due" };
  const posted = new Set(st.posted.map((p) => p.key));
  const todo = due.filter((d) => !posted.has(d.key));
  if (!todo.length) return { action: "allow", why: "already-posted" };
  const turn = postInTurn(input && input.transcript_path);
  if (turn.found) return { action: "allow", why: "posted-in-turn", satisfied: todo.map((d) => d.key), events: todo.map((d) => d.event) };
  const fresh = todo.filter((d) => !(st.blocked[d.key] && t - st.blocked[d.key] < BLOCK_TTL_MS));
  if (!fresh.length) return { action: "allow", why: "already-asked", keys: todo.map((d) => d.key) };
  return { action: "block", why: fresh.map((d) => d.event).join("+"), keys: fresh.map((d) => d.key), reason: reasonText(fresh) };
}
function reasonText(due) {
  const lines = due.map((d) => `- ${d.event}: ${d.text}`);
  return [
    "[session-post] The owner has not been told, and he is not watching this session:",
    ...lines,
    "Load the tool if needed (ToolSearch query \"select:PushNotification\"), then call PushNotification ONCE with one line under 200 characters that leads with what he must do or what finished (use or improve the line above). It skips itself when he is at the terminal; that is fine.",
    "Then end your turn. If the tool is missing or fails, run: node ~/.claude/scripts/session-post.mjs mark --event " + due[0].event + " --via <how you told him>.",
  ].join("\n");
}
/** Record that these keys were handled (posted in turn, or marked by hand). */
function markPosted(sid, keys, event, via) {
  const st = load(sid) || empty(sid);
  const at = iso();
  for (const key of keys) if (!st.posted.some((p) => p.key === key)) st.posted.push({ key, event, at, via });
  return save(st);
}
function markBlocked(sid, keys) {
  const st = load(sid) || empty(sid);
  const t = now();
  for (const k of keys) st.blocked[k] = t;
  for (const k of Object.keys(st.blocked)) if (t - st.blocked[k] > BLOCK_TTL_MS * 4) delete st.blocked[k];
  return save(st);
}
/** Manual post (CLI): record one key per event currently due, plus a free-standing quiet/other entry when none is due. */
function mark(sid, event, via, rec) {
  const due = eventsDue(rec).filter((d) => d.event === event);
  const keys = due.length ? due.map((d) => d.key) : [`${event}:${now()}`];
  return markPosted(sid, keys, event, via || "cli");
}

// ---- quiet rule (used by the wake mod and the CLI) ---------------------------------------------------------------------------
/** Pure. Has this session gone quiet with unfinished work and not told the owner since? Returns {quiet, reason, idleMin}. */
function quietDue({ rec, st, idleSince, nowMs = now(), quietMs = QUIET_MS, promptedFor = 0 }) {
  if (!rec) return { quiet: false, reason: "no-record" };
  const unfinished = W.openItems(rec).length + W.zacItems(rec).length;
  if (!unfinished) return { quiet: false, reason: "nothing-unfinished" };
  if (!idleSince || nowMs - idleSince < quietMs) return { quiet: false, reason: "not-quiet-yet" };
  if (promptedFor && promptedFor >= idleSince) return { quiet: false, reason: "already-prompted" };
  const lastPost = Math.max(0, ...((st && st.posted) || []).map((p) => Date.parse(p.at) || 0));
  if (lastPost >= idleSince) return { quiet: false, reason: "posted-since-idle" };
  return { quiet: true, reason: "quiet", idleMin: Math.floor((nowMs - idleSince) / 60_000) };
}
/** The one-line prompt the wake mod submits for a quiet session. */
function quietPrompt(rec, idleMin) {
  const open = W.openItems(rec), parked = W.zacItems(rec);
  const bits = [open.length ? `${open.length} open (${clip(open.map((i) => i.id + ": " + i.text).join("; "), 220)})` : "", parked.length ? `${parked.length} parked for Zac (${clip(parked.map((i) => i.id + ": " + (i.need || i.text)).join("; "), 160)})` : ""].filter(Boolean).join(", ");
  return `[session-post] You have been quiet ${idleMin} min with work unfinished: ${bits}. Zac does not know where this stands. Call PushNotification ONCE (load it with ToolSearch "select:PushNotification" if needed; one line under 200 characters leading with what he must do, else what you are doing and what you wait on), run \`node ~/.claude/scripts/session-post.mjs mark --event quiet\`, then keep working the open items; do not reply with a status.`;
}

module.exports = { QUIET_MS, TOOL, home, dirOf, fileOf, logFile, switchedOff, load, empty, save, log, eventsDue, postInTurn, isRealPrompt, decide, reasonText, markPosted, markBlocked, mark, quietDue, quietPrompt };
