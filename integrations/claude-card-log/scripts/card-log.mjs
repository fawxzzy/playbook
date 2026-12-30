#!/usr/bin/env node
// card-log CLI (Zac 2026-12-30): read state/cards.jsonl written by hooks/card-log.cjs.
//   node card-log.mjs show [--days 7] [--sid <prefix>]   one line per card: opened, answered/unanswered, elapsed, free text?
//   node card-log.mjs open                                cards opened and neither answered nor abandoned (state/cards/*.json)
//   node card-log.mjs off | on | status                   kill switch file state/cards/_off
// Env CARD_LOG_HOME (tests). Skill: card-log. Test: scripts/tests/card-log.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = process.env.CARD_LOG_HOME || path.join(os.homedir(), ".claude");
const logFile = path.join(home, "state", "cards.jsonl");
const dir = path.join(home, "state", "cards");
const args = process.argv.slice(2), cmd = args[0] || "show";
const opt = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const rowsAll = () => { try { return fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const mins = (ms) => (ms == null ? "?" : ms >= 3_600_000 ? (ms / 3_600_000).toFixed(1) + " h" : Math.max(1, Math.round(ms / 60_000)) + " min");

if (cmd === "show") {
  const since = Date.now() - Number(opt("days", 7)) * 86_400_000, sid = opt("sid", "");
  const rows = rowsAll().filter((r) => Date.parse(r.t) >= since && (!sid || String(r.sid).startsWith(sid)));
  const opens = new Map(rows.filter((r) => r.kind === "open").map((r) => [r.sid + ":" + r.id, r]));
  let n = 0;
  for (const r of rows) {
    if (r.kind === "answer") {
      n++;
      const o = opens.get(r.sid + ":" + r.id);
      const q = (o && o.questions[0] && o.questions[0].question) || (r.answers[0] && r.answers[0].question) || "";
      console.log(`${r.t.slice(0, 16)}Z ${r.sid} ${r.status.toUpperCase()} after ${mins(r.elapsedMs)}${r.slow ? " (slow)" : ""} source=${r.source}${r.answers.some((a) => a.freeText) ? " free-text" : ""} | ${q.slice(0, 70)} -> ${(r.answers[0] && r.answers[0].answer || r.shape || "").slice(0, 50)}`);
    } else if (r.kind === "stale") { n++; console.log(`${r.t.slice(0, 16)}Z ${r.sid} STALE card ${r.id} open ${mins(r.ageMs)}, told ${r.told}${r.abandoned ? ", abandoned" : ""}`); }
    else if (r.kind === "abandoned") { n++; console.log(`${r.t.slice(0, 16)}Z ${r.sid} ABANDONED card ${r.id} after ${mins(r.ageMs)}`); }
  }
  const unanswered = rows.filter((r) => r.kind === "answer" && r.status === "unanswered").length, slow = rows.filter((r) => r.kind === "answer" && r.slow).length;
  console.log(`cards: ${opens.size} opened, ${rows.filter((r) => r.kind === "answer").length} answered/closed (${unanswered} with no answer, ${slow} slow), ${rows.filter((r) => r.kind === "stale").length} stale reminders, ${rows.filter((r) => r.kind === "notify").length} notifications logged${n ? "" : " (no card events in range)"}`);
} else if (cmd === "open") {
  let any = false;
  try {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const st = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      for (const [id, c] of Object.entries(st.open || {})) { any = true; console.log(`${f.slice(0, 8)} ${id} open ${mins(Date.now() - c.ms)} | ${(c.questions[0] && c.questions[0].question || "").slice(0, 90)}`); }
    }
  } catch { /* no state yet */ }
  if (!any) console.log("no open cards");
} else if (cmd === "off") { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "_off"), ""); console.log("card-log: OFF"); }
else if (cmd === "on") { try { fs.rmSync(path.join(dir, "_off")); } catch { /* already on */ } console.log("card-log: ON"); }
else if (cmd === "status") console.log(fs.existsSync(path.join(dir, "_off")) ? "card-log: OFF (state/cards/_off)" : "card-log: ON");
else { console.error("usage: card-log.mjs show [--days n] [--sid p] | open | off | on | status"); process.exit(2); }
