#!/usr/bin/env node
// Stop hook: the session-post gate (Zac 2026-12-30, "sessions post when they finish, need him, or go quiet over an hour").
//
// Root cause: a session that finished, or parked something for Zac, said so only in its own transcript; he heard only when he
// asked (Finance live ~11 PM and Job done 4:33 PM, 2026-12-29, no word). This hook requires ONE PushNotification per event:
//   finish (open-work record: items, none open or parked), need (an item parked for Zac). The quiet-over-an-hour case is decided by
//   the wake mod (skills/open-work-wake) with the same lib (scripts/session-post-lib.cjs).
// It blocks a final reply at most once per event key (plus one retry block when the push after the first block failed) when the current turn holds no SUCCESSFUL PushNotification (a result that says
// "not sent"/"disabled" or is an error does not count; on this machine the real result is "Push not sent - mobile push is disabled in
// /config.") (a `session-post.mjs mark` writes its own state row and never satisfies another due key). No transcript to read = fail open. It only reads the open-work record; a
// session with no record is not covered (the contract line creates the record).
// Hard rules: never throws; any error = exit 0, no output (fail open). Decisions: ~/.claude/state/session-post.jsonl.
// Switches: env SESSION_POST=off|warn, file state/session-post/_off, `session-post.mjs off`. Test hook: OPEN_WORK_HOME.
const P = require("../scripts/session-post-lib.cjs");
const W = require("../scripts/open-work-lib.cjs");

function main(raw) {
  const input = JSON.parse(String(raw || "{}").replace(/^﻿/, "") || "{}");
  if ((input.hook_event_name || "Stop") !== "Stop") return;
  const mode = String(process.env.SESSION_POST || "block").toLowerCase();
  if (mode === "off" || P.switchedOff()) return;
  const sid = W.safeSid(input.session_id);
  if (!sid) return;
  const rec = W.load(sid);
  if (!rec) return;
  const st = P.load(sid) || P.empty(sid);
  const v = P.decide(input, rec, st);
  const base = { session: sid.slice(0, 8), project: rec.project, why: v.why };
  if (v.satisfied && v.satisfied.length) { P.markPosted(sid, v.satisfied, (v.events || []).join("+") || "post", "PushNotification"); P.log({ ...base, decision: "posted", keys: v.satisfied }); return; }
  if (v.action === "block" && mode !== "warn") {
    P.markBlocked(sid, v.keys, !!v.retry);
    P.log({ ...base, decision: "block", keys: v.keys, ...(v.undelivered ? { undelivered: v.undelivered } : {}) });
    process.stdout.write(JSON.stringify({ decision: "block", reason: v.reason }));
  } else if (v.action === "block") P.log({ ...base, decision: "warn", keys: v.keys, ...(v.undelivered ? { undelivered: v.undelivered } : {}) });
  else if (v.why !== "nothing-due") P.log({ ...base, decision: "allow", keys: v.keys, ...(v.undelivered ? { undelivered: v.undelivered } : {}) });
}

if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => { try { main(raw); } catch { /* fail open: never break a stop */ } process.exit(0); });
}
module.exports = { main };
