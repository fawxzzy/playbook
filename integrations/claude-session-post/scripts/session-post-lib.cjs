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
//   quiet  : QUIET_MS with unfinished work and neither a real owner prompt nor a post in that time (decided by the wake mod,
//            skills/open-work-wake/hooks/register.ts quietDecide(): the ONE copy of that rule; the mod submits the prompt, this
//            lib owns the post state it reads).
// The Stop hook (hooks/session-post-gate.cjs) blocks a final reply ONCE per event key (plus ONE retry block, only when the push
// that followed the first block failed, so a dead push channel still ends in the ledger line) when no SUCCESSFUL post exists in the current
// turn: a PushNotification tool call whose result is not an error and does not say "not sent"/"disabled" (this machine's real
// result is "Push not sent - mobile push is disabled in /config."); a `session-post.mjs mark` writes its own state row and never satisfies another due key.
// State: <home>/state/session-post/<session id>.json = { v:1, sid, posted:[{key,event,at,via,delivered}], blocked:{key:ts}, retried:{key:ts}, updated }.
// Decision log: <home>/state/session-post.jsonl. Needs the open-work package (scripts/open-work-lib.cjs): it owns the record.
// Pure functions + small file IO; never throws to the caller; test hook: env OPEN_WORK_HOME replaces ~/.claude.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const W = require("./open-work-lib.cjs");

const QUIET_MS = 60 * 60_000;            // a session with unfinished work and no turn for this long must post
const TAIL_BYTES = 700_000;              // transcript tail scanned for a post in the current turn
const KEEP_POSTED = 40;
const FINISH_FRESH_MS = 3 * 3600_000;    // a finish older than this is history, not news (no surprise block on an unrelated reply)
const BLOCK_TTL_MS = 6 * 3600_000;       // one block per event key, plus ONE retry block when the push then failed; after this long the key starts over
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
const PUSH_FAILED = /\bnot sent\b|\bdisabled\b|\bfailed\b|\bdenied\b|\berror\b|\bunavailable\b/i;   // result text of a push that did not go out
const EXIT_FAILED = /\bexit code [1-9]/i;                                                          // result text of a Bash call that exited non-zero
function resultText(b) {
  const c = b && b.content;
  if (typeof c === "string") return c;
  return Array.isArray(c) ? c.map((x) => (x && x.text) || "").join(" ") : "";
}
/** Transcript tail -> {found, at, scanned, failed?, unreadable?}. found = a PushNotification call after the
 *  last real prompt (or anywhere in the tail when no prompt is in the tail) WHOSE tool_result is in the tail and is a success: not
 *  is_error, and not "not sent" / "disabled" / non-zero exit. `failed` = the newest failing attempt's result text (a call without a
 *  result in the tail counts as nothing). unreadable = no transcript to look at (the gate then fails open). */
function postInTurn(file) {
  try {
    if (!file) return { found: false, scanned: 0, unreadable: true };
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
    const results = new Map();
    for (let i = from; i < objs.length; i++) {
      const c = objs[i] && objs[i].message && objs[i].message.content;
      if (Array.isArray(c)) for (const b of c) if (b && b.type === "tool_result" && b.tool_use_id) results.set(b.tool_use_id, b);
    }
    let failed = "";
    for (let i = objs.length - 1; i >= from; i--) {
      const c = objs[i] && objs[i].message && objs[i].message.content;
      if (!Array.isArray(c)) continue;
      for (const b of c) {
        const isPush = b && b.type === "tool_use" && b.name === TOOL;
        const isMark = b && b.type === "tool_use" && b.name !== TOOL && /session-post\.mjs["']?\s+mark\b/.test(String((b.input && b.input.command) || ""));
        if (!isPush && !isMark) continue;
        const r = results.get(b.id);
        if (!r) continue;   // no result in the tail: cannot say it worked
        const text = resultText(r);
        if (r.is_error === true || (isPush ? PUSH_FAILED.test(text) : EXIT_FAILED.test(text))) { failed = failed || clip((isPush ? "" : "mark command: ") + text.replace(/\s+/g, " ").trim(), 140); continue; }
        if (isMark) continue;   // a mark wrote its OWN state row for the event it named; it must never satisfy another due key (review #120 P2)
        return { found: true, at: objs[i].timestamp || "", scanned: objs.length };
      }
    }
    return failed ? { found: false, scanned: objs.length, failed } : { found: false, scanned: objs.length };
  } catch { return { found: false, scanned: 0, unreadable: true }; }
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
  if (turn.unreadable) return { action: "allow", why: "no-transcript", keys: todo.map((d) => d.key) };   // cannot prove a post either way: fail open, never block on a guess
  if (turn.found) return { action: "allow", why: "posted-in-turn", satisfied: todo.map((d) => d.key), events: todo.map((d) => d.event) };
  const recent = (m, k) => m && m[k] && t - m[k] < BLOCK_TTL_MS;
  const fresh = todo.filter((d) => !recent(st.blocked, d.key));
  if (fresh.length) return { action: "block", why: fresh.map((d) => d.event).join("+"), keys: fresh.map((d) => d.key), reason: reasonText(fresh, turn.failed), ...(turn.failed ? { undelivered: turn.failed } : {}) };
  // Asked once already. A push that then FAILED gets exactly one more block (the failure text + the ledger fallback); never a third.
  const retry = turn.failed ? todo.filter((d) => !recent(st.retried, d.key)) : [];
  if (retry.length) return { action: "block", retry: true, why: "retry:" + retry.map((d) => d.event).join("+"), keys: retry.map((d) => d.key), reason: reasonText(retry, turn.failed), undelivered: turn.failed };
  return { action: "allow", why: "already-asked", keys: todo.map((d) => d.key), ...(turn.failed ? { undelivered: turn.failed } : {}) };
}
function reasonText(due, failed) {
  const lines = due.map((d) => `- ${d.event}: ${d.text}`);
  const tail = failed
    ? [
        `Your PushNotification did NOT go out: "${failed}". He has not been told. Do not mark it posted. Put the line where he will see it: node ~/.claude/scripts/ledger.mjs add needs "<the line above>" and name the project; then run: node ~/.claude/scripts/session-post.mjs mark --event ${due[0].event} --via ledger-only (this records it as NOT delivered to his phone). Say so in your final line.`,
        "Only he can turn mobile push on (/config); it stays one open item for him until he does.",
      ]
    : [
        "Load the tool if needed (ToolSearch query \"select:PushNotification\"), then call PushNotification ONCE with one line under 200 characters that leads with what he must do or what finished (use or improve the line above).",
        "Then end your turn. If the tool is missing or says it did not send, run: node ~/.claude/scripts/ledger.mjs add needs \"<the line>\" and then node ~/.claude/scripts/session-post.mjs mark --event " + due[0].event + " --via ledger-only (recorded, not delivered).",
      ];
  return ["[session-post] The owner has not been told, and he is not watching this session:", ...lines, ...tail].join("\n");
}
/** Record that these keys were handled (posted in turn, or marked by hand). */
const UNDELIVERED_VIA = /ledger-only|not sent|disabled|failed|undelivered|denied|unavailable/i;   // a post that only reached the ledger, or whose push did not go out
/** delivered:false = recorded (so the gate and the quiet clock treat him as handled) but it never reached his phone. */
const isDelivered = (via) => !UNDELIVERED_VIA.test(String(via || ""));
function markPosted(sid, keys, event, via) {
  const st = load(sid) || empty(sid);
  const at = iso();
  for (const key of keys) if (!st.posted.some((p) => p.key === key)) st.posted.push({ key, event, at, via, delivered: isDelivered(via) });
  return save(st);
}
function markBlocked(sid, keys, retry = false) {
  const st = load(sid) || empty(sid);
  const t = now();
  const m = retry ? (st.retried = st.retried && typeof st.retried === "object" ? st.retried : {}) : st.blocked;
  for (const k of keys) m[k] = t;
  for (const mm of [st.blocked, st.retried || {}]) for (const k of Object.keys(mm)) if (t - mm[k] > BLOCK_TTL_MS * 4) delete mm[k];
  return save(st);
}
/** Manual post (CLI): record one key per event currently due, plus a free-standing quiet/other entry when none is due. */
function mark(sid, event, via, rec) {
  const due = eventsDue(rec).filter((d) => d.event === event);
  const keys = due.length ? due.map((d) => d.key) : [`${event}:${now()}`];
  return markPosted(sid, keys, event, via || "cli");
}

// The quiet rule lives in ONE place: skills/open-work-wake/hooks/register.ts quietDecide() (it needs the wake mod's clock and prompt box).
// QUIET_MS here is only the shared number; a drift test keeps it equal to the mod's.

module.exports = { QUIET_MS, TOOL, home, dirOf, fileOf, logFile, switchedOff, load, empty, save, log, eventsDue, postInTurn, isRealPrompt, decide, reasonText, markPosted, markBlocked, mark, isDelivered };
