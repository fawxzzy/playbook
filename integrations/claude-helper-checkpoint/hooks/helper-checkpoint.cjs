#!/usr/bin/env node
// helper-checkpoint (Zac 2026-12-30: "helpers checkpoint progress early so a dead one resumes where it stopped").
// Root cause: a helper (Agent / lane-worker) keeps its progress only inside its own context. When it dies (ran out of context, killed,
// no progress for 90 min: Mazer logo worker, Finance card helper, Mazer server helper) the parent has NOTHING to resume from: no worktree,
// branch, files, last command or next step, so it redoes the lane or waits. This hook keeps a checkpoint per helper, automatically and from
// its first tool call, in state/helper-checkpoints/<agent_id>.json:
//   SubagentStart      : create the record at spawn, tell the helper to note milestones (additionalContext).
//   PostToolUse /
//   PostToolUseFailure : (only inside a subagent: input.agent_id) cwd + git branch/head, files edited, last commands (ok or failed),
//                        commits, pushes, PR numbers, and NOTES: a Bash command `helper-checkpoint.mjs note --step .. --next ..` is read
//                        from the command itself, so the helper never needs to know its own id.
//   SubagentStop       : mark stopped, keep the last message; an empty last message = "ended with no report".
//   UserPromptSubmit /
//   SessionStart       : tell THIS session about its helpers that went silent (no tool call for HELPER_SILENT_MIN, default 30) or ended
//                        empty, once or twice, with the resume command. Wake prompts and owner prompts both pass here.
// Resume: `node ~/.claude/scripts/helper-checkpoint.mjs resume <agent_id>` prints a brief for the replacement helper.
// Limits: parallel tool calls of ONE helper can race on its file (last write wins; at worst one file/command row is lost); the hook costs
// one node start per tool call in every session; a helper inside one very long command looks silent (the message names the command).
// Fail-open: never throws, any error = exit 0, no output. Log: state/helper-checkpoints.jsonl (start|note|stop|silent|ended-empty).
// Switches: env HELPER_CHECKPOINT=off, file state/helper-checkpoints/_off. Test home: HELPER_CHECKPOINT_HOME. Test: scripts/tests/helper-checkpoint.test.mjs
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const FILE_TOOLS = new Set(["Edit", "Write", "NotebookEdit", "MultiEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const KEEP_MS = 7 * 24 * 3_600_000, REPORT_MAX_MS = 24 * 3_600_000, TELL_MAX = 2;
const MAX = { files: 30, cmds: 8, notes: 10, prs: 10 };

const home = () => process.env.HELPER_CHECKPOINT_HOME || path.join(os.homedir(), ".claude");
const dir = () => path.join(home(), "state", "helper-checkpoints");
const logFile = () => path.join(home(), "state", "helper-checkpoints.jsonl");
const silentMs = () => Math.max(1, Number(process.env.HELPER_SILENT_MIN) || 30) * 60_000;
const switchedOff = () => String(process.env.HELPER_CHECKPOINT || "").toLowerCase() === "off" || fs.existsSync(path.join(dir(), "_off"));
const safeId = (s) => String(s || "").replace(/[^\w-]/g, "").slice(0, 64);
// Secrets never reach the record (review F4 P2): redact BEFORE the cut so a half-cut token is not left behind.
const SHAPES = /\b(?:sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,}|xox[abprs]-[A-Za-z0-9-]{6,}|AKIA[0-9A-Z]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]{6,})/g;
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|[^\s"']+)`;
const AUTH = new RegExp(String.raw`(\bauthorization["']?\s*[=:]\s*)(?:(?:Bearer|Basic|Token)\s+)?` + VALUE, "gi");
const KEYED = new RegExp(String.raw`([\w.-]*(?:token|password|passwd|pwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|credential|key)[\w.-]*["']?\s*[=:]\s*)` + VALUE, "gi");
const FLAG = new RegExp(String.raw`(--[\w-]*(?:token|password|passwd|pwd|secret|key|credential)[\w-]*(?:=|\s+))` + VALUE, "gi");
const redact = (s) => String(s == null ? "" : s)
  .replace(AUTH, "$1[redacted]")
  .replace(/\b(Bearer|Basic)\s+[^\s"']+/gi, "$1 [redacted]")
  .replace(FLAG, "$1[redacted]")
  .replace(KEYED, "$1[redacted]")
  .replace(/(\/\/)[^\s\/:@"']+:[^\s\/@"']+@/g, "$1[redacted]@")
  .replace(SHAPES, "[redacted]");
const clip = (s, n) => redact(s).replace(/\s+/g, " ").trim().slice(0, n);
const fileOf = (agent) => path.join(dir(), `${safeId(agent)}.json`);

function load(agent) { try { const j = JSON.parse(fs.readFileSync(fileOf(agent), "utf8")); return j && typeof j === "object" ? j : null; } catch { return null; } }
function save(st) {
  fs.mkdirSync(dir(), { recursive: true });
  const f = fileOf(st.agent), tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(st));
  fs.renameSync(tmp, f);
}
function log(row) { try { fs.mkdirSync(path.dirname(logFile()), { recursive: true }); fs.appendFileSync(logFile(), JSON.stringify({ t: new Date().toISOString(), ...row }) + "\n"); } catch { /* best effort */ } }
function listAll() {
  try { return fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => load(f.slice(0, -5))).filter(Boolean); } catch { return []; }
}
const ctx = (event, text) => JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const ago = (ms) => (ms >= 3_600_000 ? Math.round(ms / 360_000) / 10 + " h" : Math.max(1, Math.round(ms / 60_000)) + " min");

function blank(agent, input, now) {
  return { v: 1, agent: safeId(agent), sid: String(input.session_id || ""), type: String(input.agent_type || ""), first: now, last: now, tools: 0, lastTool: "", cwd: "", git: null, files: [], cmds: [], prs: [], commits: 0, pushes: 0, notes: [], stopped: 0, endedEmpty: false, stopMsg: "", handedBack: false, handback: "", transcript: "", told: 0 };
}
function responseText(r) {
  if (r == null) return "";
  if (typeof r === "string") return r;
  if (Array.isArray(r)) return r.map(responseText).join(" ");
  if (typeof r === "object") return responseText(r.content != null ? r.content : r.text != null ? r.text : r.stdout != null ? [r.stdout, r.stderr].join(" ") : JSON.stringify(r));
  return String(r);
}

/** Split a command line into tokens ("..." and '...' keep their spaces). Enough for our own CLI, not a full shell parser. */
function tokenize(cmd) {
  const out = [], re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(cmd || "")))) out.push(m[1] != null ? m[1].replace(/\\(["\\])/g, "$1") : m[2] != null ? m[2] : m[3]);
  return out;
}
/** `... helper-checkpoint.mjs note --step "<done>" [--next ".."] [--evidence ".."]` -> {step,next,evidence} or null (not a note / no usable step). */
function parseNote(cmd) {
  const toks = tokenize(cmd), i = toks.findIndex((t) => /helper-checkpoint(?:\.mjs)?$/.test(t));
  if (i < 0 || toks[i + 1] !== "note") return null;
  const o = {};
  for (let k = i + 2; k < toks.length; k++) { const m = /^--(step|next|evidence|agent)$/.exec(toks[k]); if (m && k + 1 < toks.length) { o[m[1]] = toks[k + 1]; k++; } }
  const step = clip(o.step, 240);
  if (step.length < 8) return null;
  return { step, next: clip(o.next, 240), evidence: clip(o.evidence, 160), agent: safeId(o.agent) };
}

function probeGit(cwd) {
  // Two separate rev-parse calls: one call with both --abbrev-ref and --short printed the branch twice (review F4 P2), so the stored head was a branch name.
  try {
    const run = (args) => cp.spawnSync("git", ["-C", cwd, "rev-parse", ...args], { encoding: "utf8", timeout: 2500, windowsHide: true });
    const a = run(["--show-toplevel", "--abbrev-ref", "HEAD"]);
    if (a.status !== 0) return null;
    const [top, branch] = String(a.stdout).trim().split(/\r?\n/);
    const s = run(["--short", "HEAD"]);
    const head = s.status === 0 ? String(s.stdout).trim().split(/\r?\n/)[0] : "";
    return top ? { top: clip(top, 200), branch: clip(branch, 120), head: clip(head, 12) } : null;
  } catch { return null; }
}

/** One tool call of a helper -> its updated record (not saved). ok=false for PostToolUseFailure. */
function recordTool(st, input, ok, now, probe = probeGit) {
  st.tools += 1; st.last = now; st.lastTool = String(input.tool_name || "");
  if (!st.type && input.agent_type) st.type = String(input.agent_type);
  if (!st.sid && input.session_id) st.sid = String(input.session_id);
  if (input.cwd && input.cwd !== st.cwd) { st.cwd = String(input.cwd); const g = probe(st.cwd); if (g) st.git = g; }
  const ti = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  if (st.lastTool === "SubagentHandback") {
    // Live finding 2026-12-30: the harness delivers a helper's report through this tool call, so SubagentStop's last_assistant_message is EMPTY for a helper that did report.
    const v = Object.values(ti).find((x) => typeof x === "string" && x.trim());
    st.handedBack = true; st.handback = clip(v || JSON.stringify(ti), 300);
  } else if (FILE_TOOLS.has(st.lastTool)) {
    const f = clip(ti.file_path || ti.notebook_path, 260);
    if (f) { st.files = st.files.filter((x) => x !== f); st.files.push(f); if (st.files.length > MAX.files) st.files = st.files.slice(-MAX.files); }
  } else if (SHELL_TOOLS.has(st.lastTool)) {
    const cmd = String(ti.command || ""), text = ok ? responseText(input.tool_response) : String(input.error || "");
    st.cmds.push({ t: now, cmd: clip(cmd, 160), ok }); if (st.cmds.length > MAX.cmds) st.cmds = st.cmds.slice(-MAX.cmds);
    if (ok) {
      if (/\bgit\s+(?:-C\s+\S+\s+)?commit\b/.test(cmd)) st.commits += 1;
      if (/\bgit\s+(?:-C\s+\S+\s+)?push\b/.test(cmd)) st.pushes += 1;
      if (/\bgh\s+pr\s+(?:create|merge|ready|edit)\b/.test(cmd)) {
        for (const m of text.matchAll(/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/g)) if (!st.prs.includes(+m[1])) st.prs.push(+m[1]);
        st.prs = st.prs.slice(-MAX.prs);
      }
      const n = parseNote(cmd);
      if (n) { st.notes.push({ t: now, step: n.step, next: n.next, evidence: n.evidence }); if (st.notes.length > MAX.notes) st.notes = st.notes.slice(-MAX.notes); return { st, note: n }; }
    }
  }
  return { st, note: null };
}

const START_TEXT = "HELPER CHECKPOINT: your parent can only resume you if you leave a trail. A hook already logs your files, commands, commits, pushes and PRs. You add the meaning: after each milestone (worktree ready, tests green, pushed, PR opened, a decision made) and BEFORE any long wait, run `node ~/.claude/scripts/helper-checkpoint.mjs note --step \"<what is done>\" --next \"<what you do next>\" [--evidence \"<sha or PR>\"]`. Make the first note within your first 5 tool calls. If you die or run out of context, the next helper starts from that note, not from zero.";

function onEvent(input, now = Date.now(), probe = probeGit) {
  const ev = input.hook_event_name, agent = safeId(input.agent_id), rows = [];
  let out = "";
  if (ev === "SubagentStart" && agent) {
    const st = load(agent) || blank(agent, input, now);
    if (input.agent_type) st.type = String(input.agent_type);
    if (!st.sid) st.sid = String(input.session_id || "");
    save(st); rows.push({ kind: "start", agent: agent.slice(0, 12), type: st.type, sid: String(st.sid).slice(0, 8) });
    return { rows, out: ctx("SubagentStart", START_TEXT) };
  }
  if ((ev === "PostToolUse" || ev === "PostToolUseFailure") && agent) {
    const st = load(agent) || blank(agent, input, now), first = st.tools === 0;
    const r = recordTool(st, input, ev === "PostToolUse", now, probe);
    save(r.st);
    if (first) rows.push({ kind: "first-call", agent: agent.slice(0, 12), type: st.type, sid: String(st.sid).slice(0, 8), cwd: st.cwd });
    if (r.note) rows.push({ kind: "note", agent: agent.slice(0, 12), step: r.note.step, next: r.note.next, evidence: r.note.evidence });
    return { rows, out: "" };
  }
  if (ev === "SubagentStop" && agent) {
    const st = load(agent) || blank(agent, input, now);
    const said = String(input.last_assistant_message || "").trim();
    st.stopped = now; st.stopMsg = clip(said || st.handback, 300); st.endedEmpty = !said && !st.handedBack;
    if (input.agent_transcript_path) st.transcript = String(input.agent_transcript_path);
    save(st); rows.push({ kind: "stop", agent: agent.slice(0, 12), tools: st.tools, notes: st.notes.length, endedEmpty: st.endedEmpty });
    return { rows, out: "" };
  }
  if (ev === "UserPromptSubmit" || ev === "SessionStart") {
    const sid = String(input.session_id || ""), cwd = String(input.cwd || ""), told = [];
    for (const st of listAll()) {
      if (now - Math.max(st.last || 0, st.stopped || 0) > KEEP_MS) { try { fs.unlinkSync(fileOf(st.agent)); } catch { /* best effort */ } continue; }
      const mine = st.sid === sid || (ev === "SessionStart" && !st.stopped && st.cwd && st.cwd === cwd); // a /clear keeps helpers: the new session id adopts same-cwd ones
      if (!mine || (st.told || 0) >= TELL_MAX) continue;
      const idle = now - (st.last || 0);
      const kind = st.stopped ? (st.endedEmpty && now - st.stopped < REPORT_MAX_MS ? "ended-empty" : "") : (idle > silentMs() && idle < REPORT_MAX_MS ? "silent" : "");
      if (!kind) continue;
      st.told = (st.told || 0) + 1; save(st); told.push({ st, kind, idle });
      rows.push({ kind, agent: st.agent.slice(0, 12), idleMs: idle, tools: st.tools, notes: st.notes.length, told: st.told });
    }
    if (told.length) out = ctx(ev, told.map(({ st, kind, idle }) => {
      const last = st.cmds.length ? ` Last command: ${st.cmds[st.cmds.length - 1].cmd}.` : "";
      const where = st.git ? ` Branch ${st.git.branch} @ ${st.git.head}.` : "";
      const note = st.notes.length ? ` Last note: ${st.notes[st.notes.length - 1].step}` + (st.notes[st.notes.length - 1].next ? ` / next: ${st.notes[st.notes.length - 1].next}` : "") + "." : " It left no note.";
      return kind === "silent"
        ? `HELPER SILENT: ${st.type || "helper"} ${st.agent} has made no tool call for ${ago(idle)} (${st.tools} calls so far).${where}${last}${note} It may be inside one long command, or dead. Check: \`node ~/.claude/scripts/helper-checkpoint.mjs show ${st.agent}\`. If dead: TaskStop it and start a replacement from \`node ~/.claude/scripts/helper-checkpoint.mjs resume ${st.agent}\`. Do not keep waiting on it silently.`
        : `HELPER ENDED WITH NO REPORT: ${st.type || "helper"} ${st.agent} stopped ${ago(now - st.stopped)} ago with an empty last message (${st.tools} calls).${where}${last}${note} Treat its work as unverified: \`node ~/.claude/scripts/helper-checkpoint.mjs resume ${st.agent}\` gives the state to continue from.`;
    }).join("\n"));
    return { rows, out };
  }
  return { rows, out: "" };
}

/** Helpers not stopped whose last tool call is older than minutes (default HELPER_SILENT_MIN). */
function stale(now = Date.now(), { minutes, sid } = {}) {
  const lim = (minutes ? minutes * 60_000 : silentMs());
  return listAll().filter((s) => !s.stopped && now - (s.last || 0) > lim && (!sid || s.sid === sid)).sort((a, b) => a.last - b.last);
}

/** description / model of the helper from the harness's own meta file, when it can be found. */
function findMeta(st) {
  try {
    const root = path.join(home(), "projects");
    for (const proj of fs.readdirSync(root)) {
      const f = path.join(root, proj, String(st.sid), "subagents", `agent-${st.agent}.meta.json`);
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
    }
  } catch { /* none */ }
  return null;
}
const when = (ms) => (ms ? new Date(ms).toISOString().slice(11, 19) + "Z" : "?");

/** The brief a replacement helper (or the parent) starts from. Plain text. */
function resumeBrief(st, meta, now = Date.now()) {
  const L = [];
  L.push(`RESUME BRIEF for helper ${st.agent} (${st.type || (meta && meta.agentType) || "helper"}${meta && meta.model ? ", " + meta.model : ""})${meta && meta.description ? ": " + meta.description : ""}`);
  L.push(`State: ${st.stopped ? (st.endedEmpty ? "ended with NO report" : "stopped") : "last seen " + ago(now - st.last) + " ago (" + (now - st.last > silentMs() ? "silent" : "recent") + ")"}; ${st.tools} tool calls; last tool ${st.lastTool || "?"} at ${when(st.last)}.`);
  if (st.git) L.push(`Where: worktree ${st.git.top}, branch ${st.git.branch}, head ${st.git.head} at its last call in ${st.cwd}. Re-read git state before trusting this.`); else if (st.cwd) L.push(`Where: cwd ${st.cwd} (not a git checkout, or git was unavailable).`);
  if (st.notes.length) { L.push("Its own notes (oldest first):"); for (const n of st.notes) L.push(`  - ${when(n.t)} DONE: ${n.step}${n.evidence ? " [" + n.evidence + "]" : ""}${n.next ? " | NEXT: " + n.next : ""}`); }
  else L.push(`It left NO notes${st.tools >= 10 ? " in " + st.tools + " tool calls (it ignored the checkpoint rule)" : ""}: infer progress from the facts below and from git.`);
  if (st.files.length) L.push(`Files it edited (${st.files.length}, newest last): ${st.files.slice(-12).join(", ")}`);
  if (st.commits || st.pushes || st.prs.length) L.push(`Counted: ${st.commits} commit(s), ${st.pushes} push(es)${st.prs.length ? ", PR " + st.prs.map((n) => "#" + n).join(", #") : ""}.`);
  if (st.cmds.length) { L.push("Last commands:"); for (const c of st.cmds.slice(-5)) L.push(`  - ${when(c.t)} ${c.ok ? "ok  " : "FAIL"} ${c.cmd}`); }
  if (st.stopMsg) L.push(`Its last message: ${st.stopMsg}`);
  if (st.transcript) L.push(`Its transcript: ${st.transcript}`);
  L.push("Rules for the replacement: first verify (git status, git log -3, gh pr view if a PR exists); do NOT redo a finished step; continue from the last NEXT; leave your own note within 5 tool calls; the original spec and Must-be-true list still apply (take them from the parent's brief).");
  return L.join("\n");
}

function run(raw) {
  const input = JSON.parse(String(raw || "{}").replace(/^﻿/, "") || "{}");
  if (switchedOff()) return;
  const r = onEvent(input);
  for (const row of r.rows) log(row);
  if (r.out) process.stdout.write(r.out);
}

module.exports = { redact, probeGit, onEvent, recordTool, parseNote, tokenize, stale, resumeBrief, findMeta, load, save, listAll, blank, dir, fileOf, logFile, home, silentMs, switchedOff, safeId, ago, START_TEXT, FILE_TOOLS, SHELL_TOOLS, MAX, TELL_MAX };
if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { try { run(raw); } catch { /* fail open: never break a tool call */ } process.exit(0); });
}
