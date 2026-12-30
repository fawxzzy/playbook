#!/usr/bin/env node
// helper-checkpoint CLI (skill: helper-checkpoint; hook: hooks/helper-checkpoint.cjs).
//   note --step "<done>" [--next ".."] [--evidence ".."]   a helper calls this after each milestone. The PostToolUse hook reads the command
//                                                           itself and files the note under the helper's own id; this command only validates
//                                                           (--step >= 8 chars) so a bad note fails loudly. `--agent <id>` writes it directly.
//   list [--all] [--session <sid>]                          every helper record: running / silent / done / ended-empty
//   show <id>                                               one record (prefix of >= 6 chars is enough)
//   stale [--min N] [--session <sid>]                       helpers with no tool call for N min (default HELPER_SILENT_MIN or 30); exit 1 when any
//   resume <id> [--json]                                    the brief a replacement helper starts from
//   off | on | status                                       kill switch (state/helper-checkpoints/_off)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const H = require("../hooks/helper-checkpoint.cjs");

const args = process.argv.slice(2), cmd = args[0] || "list";
const flag = (n) => { const i = args.indexOf("--" + n); return i >= 0 && i + 1 < args.length && !args[i + 1].startsWith("--") ? args[i + 1] : ""; };
const has = (n) => args.includes("--" + n);
const now = Date.now();
const state = (s) => (s.stopped ? (s.endedEmpty ? "ended-empty" : "done") : now - s.last > H.silentMs() ? "silent" : "running");
function find(id) {
  const want = H.safeId(id);
  if (want.length < 6) return null;
  const exact = H.load(want);
  if (exact) return exact;
  const hits = H.listAll().filter((s) => s.agent.startsWith(want));
  return hits.length === 1 ? hits[0] : null;
}
const out = (s) => process.stdout.write(s + "\n");

if (cmd === "note") {
  const n = H.parseNote(`node helper-checkpoint.mjs ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
  if (!n) { process.stderr.write("note needs --step \"<what is done>\" (at least 8 characters); optional --next, --evidence\n"); process.exit(2); }
  const agent = flag("agent");
  if (agent) {
    const st = H.load(agent) || H.blank(agent, { session_id: process.env.CLAUDE_CODE_SESSION_ID || "" }, now);
    st.notes.push({ t: now, step: n.step, next: n.next, evidence: n.evidence }); st.notes = st.notes.slice(-H.MAX.notes); st.last = now;
    H.save(st); out(`noted for ${agent}: ${n.step}`);
  } else out(`noted (the PostToolUse hook files it under your agent id): ${n.step}${n.next ? " | next: " + n.next : ""}`);
} else if (cmd === "list") {
  const sid = flag("session"), all = has("all");
  const rows = H.listAll().filter((s) => (!sid || s.sid.startsWith(sid)) && (all || !s.stopped || now - s.stopped < 6 * 3_600_000)).sort((a, b) => b.last - a.last);
  if (!rows.length) out("no helper records" + (all ? "" : " (use --all for finished ones)"));
  for (const s of rows) out(`${state(s).padEnd(11)} ${s.agent.slice(0, 12).padEnd(12)} ${(s.type || "?").padEnd(14)} sid ${String(s.sid).slice(0, 8)} calls ${String(s.tools).padStart(3)} notes ${s.notes.length} idle ${H.ago(now - s.last)}${s.git ? " " + s.git.branch : ""}`);
} else if (cmd === "show" || cmd === "resume") {
  const s = find(args[1] || "");
  if (!s) { process.stderr.write("no single helper record for that id (give at least 6 characters of the id; `list --all` shows them)\n"); process.exit(1); }
  if (cmd === "show") out(JSON.stringify(s, null, 2));
  else if (has("json")) out(JSON.stringify({ record: s, meta: H.findMeta(s), brief: H.resumeBrief(s, H.findMeta(s), now) }, null, 2));
  else out(H.resumeBrief(s, H.findMeta(s), now));
} else if (cmd === "stale") {
  const min = Number(flag("min")) || 0, rows = H.stale(now, { minutes: min || undefined, sid: flag("session") || undefined });
  if (!rows.length) out("none");
  for (const s of rows) out(`${s.agent} ${s.type || "?"} idle ${H.ago(now - s.last)} calls ${s.tools} notes ${s.notes.length}${s.cmds.length ? " last: " + s.cmds[s.cmds.length - 1].cmd : ""}`);
  process.exit(rows.length ? 1 : 0);
} else if (cmd === "off" || cmd === "on" || cmd === "status") {
  const f = path.join(H.dir(), "_off");
  if (cmd === "off") { fs.mkdirSync(H.dir(), { recursive: true }); fs.writeFileSync(f, "off\n"); out("helper-checkpoint OFF (file state/helper-checkpoints/_off)"); }
  else if (cmd === "on") { try { fs.unlinkSync(f); } catch { /* already on */ } out("helper-checkpoint ON"); }
  else out(H.switchedOff() ? "OFF" : "ON");
} else { process.stderr.write("usage: helper-checkpoint.mjs note|list|show|stale|resume|off|on|status\n"); process.exit(2); }
