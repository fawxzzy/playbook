#!/usr/bin/env node
// Stop hook: the open-work gate (Zac 2026-12-29, "Fix the stalling").
//
// A session may not end a turn while its own open-work record has open items AND nothing runs (no subagent / background task)
// AND no wake is scheduled within 30 min (a session cron or ScheduleWakeup row in input.session_crons). It blocks with the exact
// commands to continue, close, park or schedule. At most MAX_BLOCKS blocks per unchanged item set per 30 min; after that it lets
// the turn end and logs `gate-exhausted`, and the wake mod (skills/open-work-wake) resumes the idle session.
// The record is created from the `Understood: ... | Done means: ...` contract line in the transcript (or `open-work.mjs begin`).
//
// Hard rules: never throws; any error = exit 0, no output (fail open). Every decision is appended to
// ~/.claude/state/open-work-gate.jsonl. Switches: env OPEN_WORK_GATE=off|warn, or `open-work.mjs off`. Test hook: OPEN_WORK_HOME.
// Runs alongside hooks/stop-wrap.cjs (parallel; any block wins); the two never share state.
const fs = require("fs");
const path = require("path");
const L = require("../scripts/open-work-lib.cjs");

function log(row) {
  try {
    const f = path.join(L.home(), "state", "open-work-gate.jsonl");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, JSON.stringify(row) + "\n");
  } catch { /* logging is optional */ }
}

function main(raw) {
  const input = JSON.parse(String(raw || "{}").replace(/^﻿/, "") || "{}");
  if ((input.hook_event_name || "Stop") !== "Stop") return;
  const mode = String(process.env.OPEN_WORK_GATE || "block").toLowerCase();
  if (L.switchedOff()) return;
  const rec = L.ensureRecord(input);
  const v = L.decide(input, rec);
  const crons = Array.isArray(input.session_crons) && input.session_crons.length ? JSON.stringify(input.session_crons).slice(0, 300) : undefined;
  if (rec && v.why !== "no-record") L.save(rec); // persists the block counter and helper clock
  const open = rec ? L.openItems(rec).length : 0;
  const base = { at: new Date().toISOString(), session: L.safeSid(input.session_id).slice(0, 8), open, why: v.why, detail: v.detail, crons };
  if (v.action === "block" && mode !== "warn") {
    log({ ...base, decision: "block" });
    process.stdout.write(JSON.stringify({ decision: "block", reason: v.reason }));
  } else if (v.action === "block") log({ ...base, decision: "warn" });
  else if (open || v.why === "gate-exhausted") log({ ...base, decision: "allow" });
}

if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => { try { main(raw); } catch { /* fail open: never break a stop */ } process.exit(0); });
}
module.exports = { main };
