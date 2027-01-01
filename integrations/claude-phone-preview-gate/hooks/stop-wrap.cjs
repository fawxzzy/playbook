#!/usr/bin/env node
// Stop + SubagentStop hook: the reply gate ("quiet while working, one wrap at the end"; Zac 2026-12-09).
//
// Stop (main session): checks the final reply against the reply rules in ~/.claude/CLAUDE.md and blocks ONCE with a
// plain reason when it breaks one. Rules:
//   tag      reply must start with a [Project] tag (or "Quick summary:" for ATLAS output)
//   length   more than MAX_LINES non-empty lines outside code fences and <details> blocks
//   offer    "want me to ...?" style offers (CLAUDE.md: no offers)
//   running  a long reply while background work (agents, shells, workflows) is still running: the summary comes once,
//            when nothing is running; until then a reply is a pulse of at most PULSE_LINES lines.
//            Dev servers, tunnels and watchers kept on purpose are exempt (KEEP_RE).
// SubagentStop: never blocks; only refreshes the status file.
// Both events write ~/.claude/state/now/<session>.json { at, event, running: [{type, what}] } for the status line.
//
// Hard rules: never throws, any error = exit 0 with no output. Blocks at most once per stop (stop_hook_active = pass).
// Every Stop decision is appended to ~/.claude/state/stop-wrap.jsonl { at, session, decision, reasons, lines, running }.
// Mode: env STOP_WRAP_MODE = block (default) | warn (log only) | off. Test hook: STOP_WRAP_HOME replaces ~/.claude.
const fs = require("fs");
const path = require("path");
const os = require("os");

const MAX_LINES = 30;   // T3 cap is 25; 5 lines of slack so a table border does not trip it
const PULSE_LINES = 6;  // "at most 3 lines" plus slack for the tag line and a wrapped line
// Career stall (Zac 2026-12-29): a queue, plan or phase never waits for his OK.
const STALL_RE = /\b(?:awaiting (?:your |zac'?s )?(?:approval|ok|yes)|approve (?:the |this )?(?:fill )?(?:queue|batch|plan|phase)|(?:queue|plan|next phase|batch)\b[^.\n]{0,40}(?:waits? for|awaiting|needs?) (?:your|zac'?s) (?:approval|ok|yes))/i;
const OFFER_RE = /\b(?:want me to|would you like me to|do you want me to|let me know if you(?:'d| would) like|shall i\b)/i;
const DONE_RE = /^(?:complete|done|finish|fail|kill|stop|cancel|exit|error|success|timed?[ _-]?out)/i;
const KEEP_RE = /devserver|dev[- ]server|preview-link|tunnel|cloudflared|ngrok|\bvite\b|next dev|npm run (?:dev|start|preview)|\bserve\b|--watch\b|\bwatch\b|live updates for artifact/i; // last one: the Artifact tool's publish subscription, a monitor that never ends
const TAG_RE = /^(?:\[[^\]\n]{1,60}\]|Quick summary:)/;

// Preview links (Zac 2026-12-29): a LAN url (same-Wi-Fi only) is never a deliverable, and a trycloudflare url may be sent only after
// `preview-link.mjs check` / `tunnel start` recorded a passing load check for its host in state/link-checks.jsonl (the names did not resolve twice).
const LAN_RE = /\bhttps?:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d+)?/i;
const TUNNEL_RE = /\bhttps:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/gi;
const LINK_OK_MS = 6 * 3600 * 1000;

const home = () => process.env.STOP_WRAP_HOME || path.join(os.homedir(), ".claude");

/** Rows of state/link-checks.jsonl ({ t, kind, url, ok, phone? }); [] when there are none. */
function linkCheckRows() {
  try { return fs.readFileSync(path.join(home(), "state", "link-checks.jsonl"), "utf8").trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}

/** Hosts of tunnel urls in the reply that have no passing load-check receipt in the last 6 h. */
function unverifiedTunnelHosts(msg, now = Date.now()) {
  const hosts = [...new Set([...String(msg).matchAll(TUNNEL_RE)].map((m) => m[1].toLowerCase()))];
  if (!hosts.length) return [];
  const rows = linkCheckRows();
  const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };
  return hosts.filter((h) => !rows.some((r) => r.ok === true && now - Date.parse(r.t) < LINK_OK_MS && hostOf(r.url) === h));
}

/** Phone gate (Zac 2026-12-30, the Roblox 3D preview stuck loading on his iPhone): a tunnel link also needs a passing phone-size/phone-browser receipt
 *  (scripts/lib/phone-preview-lib.cjs); a heavy page checked only in emulation must say EMULATED ONLY. F2 (2026-12-31): the same for a claude.ai
 *  artifact link and a deployed url (*.vercel.app, fawxzzy.com family) that is declared a preview (a `check` row, a receipt, or the word "preview" on
 *  its line); a report or a plain "live at" mention is left alone (lib previewKind / previewLinkIssues). Kill switch PHONE_PREVIEW_GATE=off|warn.
 *  Fail-open if the lib is missing. Returns [{ host | url, why }]. */
function tunnelPhoneIssuesFor(msg) {
  try {
    const hosts = [...new Set([...String(msg).matchAll(TUNNEL_RE)].map((m) => m[1].toLowerCase()))];
    const lib = require(path.join(__dirname, "..", "scripts", "lib", "phone-preview-lib.cjs"));
    return [...(hosts.length ? lib.tunnelPhoneIssues(hosts, msg) : []), ...(/https?:\/\//i.test(msg) ? lib.previewLinkIssues(msg, { rows: linkCheckRows() }) : [])];
  } catch { return []; }
}

/** Non-empty lines a person reads: code fences and <details> blocks do not count. */
function countLines(text) {
  let n = 0, fence = false, details = 0;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    if (/<details\b/i.test(line)) details++;
    const inDetails = details > 0;
    if (/<\/details>/i.test(line)) details = Math.max(0, details - 1);
    if (inDetails || !line) continue;
    if (/^\|?\s*:?-{3,}/.test(line)) continue; // table separator row
    n++;
  }
  return n;
}

/** Background work still in flight, minus things kept running on purpose. */
function runningTasks(input) {
  const out = [];
  for (const t of Array.isArray(input.background_tasks) ? input.background_tasks : []) {
    if (!t || typeof t !== "object") continue;
    if (t.status && DONE_RE.test(String(t.status))) continue;
    const what = String(t.description || t.name || t.command || t.agent_type || t.tool || t.id || "task").replace(/\s+/g, " ").slice(0, 80);
    const type = String(t.type || "task");
    const keep = type !== "subagent" && KEEP_RE.test(`${t.command || ""} ${t.description || ""} ${t.name || ""}`);
    out.push({ type, what, keep });
  }
  return out;
}

function judge(input) {
  const msg = String(input.last_assistant_message || "").trim();
  const lines = countLines(msg);
  const all = runningTasks(input);
  const running = all.filter((t) => !t.keep);
  const reasons = [];
  if (!msg) return { reasons, lines, running, all };
  if (!TAG_RE.test(msg)) reasons.push("tag");
  if (lines > MAX_LINES) reasons.push("length");
  if (OFFER_RE.test(msg.replace(/```[\s\S]*?```/g, ""))) reasons.push("offer");
  if (STALL_RE.test(msg.replace(/```[\s\S]*?```/g, ""))) reasons.push("stall");
  if (running.length && lines > PULSE_LINES) reasons.push("running");
  if (LAN_RE.test(msg)) reasons.push("lan");
  const badHosts = unverifiedTunnelHosts(msg);
  if (badHosts.length) reasons.push("tunnel");
  const phoneIssues = tunnelPhoneIssuesFor(msg);
  if (phoneIssues.length) reasons.push("phone");
  return { reasons, lines, running, all, badHosts, phoneIssues };
}

function reasonText(v) {
  const parts = [];
  if (v.reasons.includes("running")) {
    const names = v.running.slice(0, 4).map((t) => `${t.type}: ${t.what}`).join("; ");
    parts.push(`${v.running.length} background task(s) still running (${names}${v.running.length > 4 ? "; ..." : ""}). The summary comes once, when nothing is running. Until then reply with a pulse of at most 3 lines ("Waiting on: ..."), or keep working. Stop any task that is finished or no longer needed.`);
  }
  if (v.reasons.includes("length")) parts.push(`Reply is ${v.lines} lines; the cap is 25 (T3). Cut it to the tier format and move overflow to the ledger or a linked file.`);
  if (v.reasons.includes("tag")) parts.push("Reply must start with the [Project] tag.");
  if (v.reasons.includes("offer")) parts.push('Remove the offer ("want me to ...?"). Do the work, or list a genuine decision under Needs you.');
  if (v.reasons.includes("stall")) parts.push("Stall: a queue, plan or next phase never waits for Zac's OK (career rule 2026-12-29). Run it now; park only his own steps (accounts, terms, certify/attest, CAPTCHA, codes, deletions, forward/delete rules) and keep going.");
  if (v.reasons.includes("lan")) parts.push("NOT SHAREABLE: the reply carries a home-network URL (192.168.x / 10.x / 172.16-31.x) that only works on the same Wi-Fi as this PC. Never send it. Publish a lasting claude.ai artifact (node ~/.claude/scripts/preview-link.mjs artifact ...) and send that, or a verified tunnel as fallback (skill options-page, Preview links: artifact first).");
  if (v.reasons.includes("tunnel")) parts.push(`Unverified tunnel link (${(v.badHosts || []).slice(0, 2).join(", ")}): no passing load check on record in the last 6 h; tunnel names have failed to resolve twice. Run node ~/.claude/scripts/preview-link.mjs check <url> --marker <text> and send the link only after it prints LINK OK, or send a lasting claude.ai artifact instead.`);
  if (v.reasons.includes("phone")) parts.push(`Preview link not checked on a phone (${(v.phoneIssues || []).slice(0, 2).map((x) => (x.url || x.host) + ": " + x.why).join("; ")}). Zac 2026-12-30: the Roblox 3D preview got stuck loading on his iPhone and nobody had opened it first. Run node ~/.claude/scripts/phone-preview-gate.mjs capture --url <the page that will open> --deliver <the link you send> (artifact, deployed, tunnel and options links all count), Read every PNG, then looked --receipt <id> --observed "..."; a 3D/WebGL page also needs a Phone Checks row and the words EMULATED ONLY. Kill switch PHONE_PREVIEW_GATE=off|warn.`);
  parts.push("Reply gate (hooks/stop-wrap.cjs): resend the corrected reply. If Zac asked a direct question that truly needs this length, resend it unchanged; the gate blocks only once.");
  return parts.join(" ");
}

function writeNow(input, event, all) {
  try {
    const sid = String(input.session_id || "").replace(/[^A-Za-z0-9_-]/g, "");
    if (!sid) return;
    const dir = path.join(home(), "state", "now");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, sid + ".json"), JSON.stringify({ at: new Date().toISOString(), event, running: all.map(({ type, what, keep }) => ({ type, what, keep })) }));
    // One file per session piles up: drop files not touched for 7 days (best effort, cheap).
    if (Math.random() < 0.05) {
      const cut = Date.now() - 7 * 86400000;
      for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); try { if (fs.statSync(p).mtimeMs < cut) fs.unlinkSync(p); } catch { /* skip */ } }
    }
  } catch { /* status file is optional */ }
}

function log(row) {
  try {
    const f = path.join(home(), "state", "stop-wrap.jsonl");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, JSON.stringify(row) + "\n");
  } catch { /* logging is optional */ }
}

function main(raw) {
  const mode = (process.env.STOP_WRAP_MODE || "block").toLowerCase();
  if (mode === "off") return;
  const input = JSON.parse(String(raw || "{}").replace(/^﻿/, "") || "{}");
  const event = input.hook_event_name || "Stop";
  if (event === "SubagentStop") { writeNow(input, event, runningTasks(input)); return; }
  const v = judge(input);
  writeNow(input, event, v.all);
  const base = { at: new Date().toISOString(), session: String(input.session_id || "").slice(0, 8), lines: v.lines, running: v.running.length };
  if (input.stop_hook_active) { log({ ...base, decision: "skip", reasons: v.reasons }); return; }
  if (!v.reasons.length) { log({ ...base, decision: "pass", reasons: [] }); return; }
  if (mode === "warn") { log({ ...base, decision: "warn", reasons: v.reasons }); return; }
  log({ ...base, decision: "block", reasons: v.reasons });
  process.stdout.write(JSON.stringify({ decision: "block", reason: reasonText(v) }));
}

if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => { try { main(raw); } catch { /* never break a stop */ } process.exit(0); });
}

module.exports = { unverifiedTunnelHosts, countLines, runningTasks, judge, reasonText, MAX_LINES, PULSE_LINES };
