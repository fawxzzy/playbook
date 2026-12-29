#!/usr/bin/env node
// open-work.mjs: the session's list of work that is still open (anti-stall rule, Zac 2026-12-29).
//   begin --done-means "<text>" [--item "<text>" ...] [--project p]   start or extend this session's record
//   add "<text>"                                                      one more open item
//   done <id|--all> --evidence "<what proves it>"                     close an item (evidence is required)
//   park <id> --need "<exact thing only Zac can do>"                  hand an item to Zac (never a plan/queue approval)
//   reopen <id>                                                       put an item back to open
//   show [--json] [--all]                                             this session (or every record with --all)
//   off | on                                                          kill switch for the Stop gate and the wake mod
// The session is CLAUDE_CODE_SESSION_ID (or --sid). The Stop gate (hooks/open-work-gate.cjs) refuses to end a turn while an item is
// open and nothing runs or will wake the session; see skills/open-work/SKILL.md.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const require = createRequire(import.meta.url);
const L = require("./open-work-lib.cjs");

const argv = process.argv.slice(2);
const cmd = argv[0] || "show";
const flags = {}, pos = [], items = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const k = a.slice(2), nxt = argv[i + 1];
    if (nxt !== undefined && !nxt.startsWith("--")) { if (k === "item") items.push(nxt); else flags[k] = nxt; i++; } else flags[k] = true;
  } else pos.push(a);
}
const sid = L.safeSid(flags.sid || process.env.CLAUDE_CODE_SESSION_ID || "");
const out = (s) => process.stdout.write(s + "\n");
const fail = (s, code = 2) => { process.stderr.write(s + "\n"); process.exit(code); };
const need = () => { if (!sid) fail("open-work: no session id (CLAUDE_CODE_SESSION_ID is unset); pass --sid <id>."); };

if (cmd === "off" || cmd === "on") {
  fs.mkdirSync(L.dirOf(), { recursive: true });
  const f = path.join(L.dirOf(), "_off");
  if (cmd === "off") fs.writeFileSync(f, new Date().toISOString()); else { try { fs.unlinkSync(f); } catch { /* already on */ } }
  out(`open-work gate and wake: ${cmd === "off" ? "OFF (every session)" : "ON"}`);
} else if (cmd === "show") {
  if (flags.all) {
    const recs = L.listRecords().sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    if (flags.json) out(JSON.stringify(recs, null, 1)); else if (!recs.length) out("open-work: no records"); else recs.forEach((r) => out(L.show(r) + "\n"));
  } else {
    need();
    const rec = L.load(sid);
    out(flags.json ? JSON.stringify(rec, null, 1) : L.show(rec));
  }
} else if (cmd === "begin") {
  need();
  const dm = typeof flags["done-means"] === "string" ? flags["done-means"] : "";
  if (!dm && !items.length) fail('usage: begin --done-means "<text>" [--item "<text>" ...] [--project p]');
  let rec = L.load(sid);
  const list = items.length ? items : L.splitDoneMeans(dm);
  if (!rec) rec = L.newRecord(sid, { project: typeof flags.project === "string" ? flags.project : L.projectOf(process.cwd()), cwd: process.cwd(), doneMeans: dm, items: list });
  else { for (const t of list) rec.items.push({ id: L.nextId(rec), text: L.clip(t, 240), state: "open", since: L.iso() }); if (dm) rec.doneMeans = L.clip(rec.doneMeans ? rec.doneMeans + " ; " + dm : dm, 600); }
  L.save(rec); out(L.show(rec));
} else if (cmd === "add") {
  need();
  const text = pos.join(" ").trim(); if (!text) fail('usage: add "<text>"');
  const rec = L.load(sid) || L.newRecord(sid, { project: L.projectOf(process.cwd()), cwd: process.cwd(), doneMeans: "", items: [] });
  rec.items.push({ id: L.nextId(rec), text: L.clip(text, 240), state: "open", since: L.iso() });
  L.save(rec); out(L.show(rec));
} else if (cmd === "done" || cmd === "park" || cmd === "reopen") {
  need();
  const rec = L.load(sid); if (!rec) fail("open-work: no record for this session.");
  const targets = flags.all ? rec.items.filter((i) => i.state === "open") : rec.items.filter((i) => pos.includes(i.id));
  if (!targets.length) fail(flags.all ? "open-work: nothing open." : `open-work: no item ${pos.join(", ") || "(id missing)"}; ids: ${rec.items.map((i) => i.id).join(" ")}`);
  if (cmd === "done") {
    const err = L.evidenceError(flags.evidence); if (err) fail("open-work: " + err);
    for (const i of targets) { i.state = "done"; i.evidence = L.clip(flags.evidence, 240); i.doneAt = L.iso(); delete i.need; }
  } else if (cmd === "park") {
    const n = typeof flags.need === "string" ? flags.need.trim() : "";
    if (n.length < 12) fail('open-work: park needs --need "<the exact thing only Zac can do>" (12+ chars).');
    if (/\b(?:approv|ok|yes|confirm|go-?ahead|sign[- ]?off)\w*\b.*\b(?:plan|queue|batch|phase|next step)\b|\b(?:plan|queue|batch|phase)\b.*\b(?:approv|ok|yes|confirm|go-?ahead)\w*/i.test(n)) fail("open-work: a plan, queue, batch or phase never waits for Zac's OK. Run it. Park only his own steps (account, terms, certify/attest, CAPTCHA, codes, deletions, secrets, DB/credential/DNS/billing decisions).");
    for (const i of targets) { i.state = "zac"; i.need = L.clip(n, 240); }
  } else for (const i of targets) { i.state = "open"; delete i.doneAt; }
  L.save(rec); out(L.show(rec));
} else fail("usage: open-work.mjs begin|add|done|park|reopen|show|off|on");
