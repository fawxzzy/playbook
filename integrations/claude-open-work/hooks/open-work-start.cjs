#!/usr/bin/env node
// SessionStart hook: carry the open-work record over /clear and say what is open (anti-stall rule, Zac 2026-12-29).
// A /clear changes the session id, so the record of the cleared context is adopted by the new id (matched through CLAUDE_PID and the
// handoff pending file, else the newest handoff of the last 15 min). Prints additionalContext listing the open items so the resumed
// session starts from its own Done means instead of a status report. Never throws; any error = exit 0, no output.
const L = require("../scripts/open-work-lib.cjs");

function main(raw) {
  const input = JSON.parse(String(raw || "{}").replace(/^﻿/, "") || "{}");
  if (L.switchedOff()) return;
  const sid = L.safeSid(input.session_id);
  if (!sid) return;
  L.prune();
  const source = String(input.source || "");
  let rec = L.load(sid);
  if (!rec && /^(?:clear|compact|resume)$/.test(source)) rec = L.adoptForNewSession(sid);
  if (!rec) return;
  const open = L.openItems(rec);
  if (!open.length) return;
  const ctx = `Open work carried over (${rec.adoptedFrom ? "adopted from " + String(rec.adoptedFrom).slice(0, 8) : "this session"}): ${open.length} item(s) still open. DONE MEANS: ${rec.doneMeans || "(not recorded)"}. ${open.map((i) => i.id + ": " + L.clip(i.text, 140)).join(" | ")}. Work them now, no status reply: the Stop gate refuses to end a turn while any is open and nothing runs or will wake you. Close with: node ~/.claude/scripts/open-work.mjs done <id> --evidence "<proof>"; park only Zac's own steps with park <id> --need "<exact thing>".`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: ctx } }));
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => { try { main(raw); } catch { /* never break a start */ } process.exit(0); });
