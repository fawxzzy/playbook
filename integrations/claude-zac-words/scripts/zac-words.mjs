#!/usr/bin/env node
// zac-words: quote Zac's exact words before any record says he said, picked, chose or approved something (Zac 2026-12-30).
//   node zac-words.mjs find "<a few of his words>" [--sid <id>] [--any]   typed messages of this session (or --sid, or any recent session) containing them
//   node zac-words.mjs last [-n 3] [--sid <id>]                           his newest typed messages with their `where`
//   node zac-words.mjs cite --quote "<exact words>" --where <sid>[:L<line>]   verify, then print the receipt line to paste into the record
//   node zac-words.mjs cite --quote "<card label>" --where card:<sid>:L<line>  a clicked card answer; the receipt says it is NOT his typed words
//   node zac-words.mjs check "<text>" | --file <f>                        would the claim gate let this text through? exit 0 ok, 1 refused
//   node zac-words.mjs off | on | status                                  kill switch for the gate (file state/zac-words/_off)
// The gate hooks/zac-words-gate.cjs refuses a writer command (open-work, ledger, board-sync, decisions, spec-brief) whose text claims what
// Zac said or picked unless it carries a verified receipt: `Zac typed: "<his words>" (<sid8>:L<line>)`. Skill: zac-words.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Z = require(path.join(here, "zac-words-lib.cjs"));
const argv = process.argv.slice(2);
const cmd = argv[0];
const val = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const has = (k) => argv.includes(k);
const out = (s) => process.stdout.write(s + "\n");
const sid = () => (val("--sid") || process.env.CLAUDE_CODE_SESSION_ID || "").toLowerCase();
const offFile = () => path.join(Z.home(), "state", "zac-words", "_off");

function recentSessions(days = 7) {
  const proj = path.join(Z.home(), "projects"), cutoff = Date.now() - days * 86400000, res = [];
  try {
    for (const d of fs.readdirSync(proj, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      for (const n of fs.readdirSync(path.join(proj, d.name))) {
        if (!n.endsWith(".jsonl")) continue;
        try { if (fs.statSync(path.join(proj, d.name, n)).mtimeMs >= cutoff) res.push(n.slice(0, -6)); } catch { /* skip */ }
      }
    }
  } catch { /* none */ }
  return res;
}

function main() {
  if (cmd === "find") {
    const q = argv[1] && !argv[1].startsWith("--") ? argv[1] : "";
    if (!q) { process.stderr.write('usage: zac-words.mjs find "<a few of his words>" [--sid <id>] [--any]\n'); return 2; }
    const ids = has("--any") ? recentSessions() : [sid()];
    if (!ids[0]) { process.stderr.write("zac-words: no session id (set CLAUDE_CODE_SESSION_ID, or pass --sid / --any).\n"); return 2; }
    let n = 0;
    for (const id of ids) for (const r of Z.find(q, id)) { n++; out(`${r.where}  ${r.ts}  ${r.excerpt}`); }
    if (!n) out("no typed message of Zac's contains those words (a card answer or a paraphrase does not count).");
    return n ? 0 : 1;
  }
  if (cmd === "last") {
    const id = sid(); if (!id) { process.stderr.write("zac-words: no session id.\n"); return 2; }
    const rows = Z.lastTyped(id, Number(val("-n", 3)) || 3);
    for (const r of rows) out(`${r.where}  ${r.ts}  ${r.excerpt}`);
    return rows.length ? 0 : 1;
  }
  if (cmd === "cite") {
    const v = Z.verify({ quote: val("--quote", ""), where: val("--where", "") });
    if (!v.ok) { process.stderr.write("zac-words: REFUSED. " + v.error + "\n"); return 1; }
    out(Z.renderReceipt(v.receipt));
    return 0;
  }
  if (cmd === "check") {
    const text = val("--file") ? fs.readFileSync(val("--file"), "utf8") : (argv[1] && !argv[1].startsWith("--") ? argv[1] : "");
    const r = Z.checkClaimText(text);
    if (has("--json")) out(JSON.stringify(r)); else if (!r.claims) out("no claim about Zac in this text: the gate lets it through."); else if (r.ok) out(`claim carries ${r.receipts.length} verified receipt(s): ok.`); else { out("REFUSED:"); r.problems.forEach((p) => out("  - " + p)); }
    return r.ok ? 0 : 1;
  }
  if (cmd === "off" || cmd === "on") {
    fs.mkdirSync(path.dirname(offFile()), { recursive: true });
    if (cmd === "off") fs.writeFileSync(offFile(), new Date().toISOString()); else { try { fs.unlinkSync(offFile()); } catch { /* already on */ } }
    out(`zac-words gate: ${cmd === "off" ? "OFF" : "ON"}`);
    return 0;
  }
  if (cmd === "status") { out(`zac-words gate: ${fs.existsSync(offFile()) ? "OFF (file)" : (process.env.ZAC_WORDS_GATE || "on (deny)")}`); return 0; }
  process.stderr.write('usage: zac-words.mjs find|last|cite|check|off|on|status (see the file header)\n');
  return 2;
}
process.exit(main());
void os;
