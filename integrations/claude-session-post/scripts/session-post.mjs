#!/usr/bin/env node
// session-post.mjs: tell the owner when a session finishes, needs him, or goes quiet (Zac 2026-12-30).
//   show [--json]                          what is due for this session and what was already posted
//   mark --event finish|need|quiet [--via "<how he was told>"]   record a post made some other way (the Stop gate trusts it)
//   test                                   dry-run the Stop decision against this session's transcript (no state written)
//   off | on                               kill switch for the Stop gate and the quiet prompt (every session)
// The session is CLAUDE_CODE_SESSION_ID (or --sid). The Stop hook hooks/session-post-gate.cjs blocks a final reply once per event
// when the turn holds no PushNotification call; skills/session-post/SKILL.md has the rule and the traps.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const require = createRequire(import.meta.url);
const P = require("./session-post-lib.cjs");
const W = require("./open-work-lib.cjs");

const argv = process.argv.slice(2);
const cmd = argv[0] || "show";
const flags = {};
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) { const k = a.slice(2), nxt = argv[i + 1]; if (nxt !== undefined && !nxt.startsWith("--")) { flags[k] = nxt; i++; } else flags[k] = true; }
}
const sid = W.safeSid(flags.sid || process.env.CLAUDE_CODE_SESSION_ID || "");
const out = (s) => process.stdout.write(s + "\n");
const fail = (s, code = 2) => { process.stderr.write(s + "\n"); process.exit(code); };

if (cmd === "off" || cmd === "on") {
  fs.mkdirSync(P.dirOf(), { recursive: true });
  const f = path.join(P.dirOf(), "_off");
  if (cmd === "off") fs.writeFileSync(f, new Date().toISOString()); else { try { fs.unlinkSync(f); } catch { /* already on */ } }
  out(`session-post gate and quiet prompt: ${cmd === "off" ? "OFF (every session)" : "ON"}`);
} else {
  if (!sid) fail("session-post: no session id (CLAUDE_CODE_SESSION_ID is unset); pass --sid <id>.");
  const rec = W.load(sid), st = P.load(sid) || P.empty(sid);
  if (cmd === "show") {
    const due = P.eventsDue(rec), posted = new Set(st.posted.map((p) => p.key));
    if (flags.json) out(JSON.stringify({ sid, due: due.map((d) => ({ ...d, posted: posted.has(d.key) })), posted: st.posted }, null, 1));
    else {
      out(`session-post ${sid.slice(0, 8)}: ${rec ? `record ${rec.project || "?"}, ${W.openItems(rec).length} open, ${W.zacItems(rec).length} parked` : "no open-work record (not covered)"}`);
      for (const d of due) out(`  ${posted.has(d.key) ? "[posted]" : "[DUE]   "} ${d.event}: ${d.text}`);
      if (!due.length) out("  nothing due");
      for (const p of st.posted.slice(-5)) out(`  posted ${p.at} ${p.event} via ${p.via}`);
    }
  } else if (cmd === "mark") {
    const ev = String(flags.event || "");
    if (!["finish", "need", "quiet"].includes(ev)) fail("usage: mark --event finish|need|quiet [--via \"<how>\"]");
    const s = P.mark(sid, ev, typeof flags.via === "string" ? flags.via : "cli", rec);
    out(`session-post: recorded ${ev} post (${s.posted.length} on record)`);
  } else if (cmd === "test") {
    if (!rec) fail("session-post: no open-work record for this session.");
    const tp = typeof flags.transcript === "string" ? flags.transcript : "";
    const v = P.decide({ transcript_path: tp }, rec, st);
    out(JSON.stringify({ ...v, reason: v.reason ? v.reason.split("\n")[0] + " ..." : undefined }, null, 1));
  } else fail(`session-post: unknown command ${cmd}`);
}
