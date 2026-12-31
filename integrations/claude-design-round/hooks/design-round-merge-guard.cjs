#!/usr/bin/env node
// design-round-merge-guard (Zac 2026-12-30: "nothing merged before my pick"). PreToolUse, matcher Bash|PowerShell.
// Denies `gh pr merge <n|url|branch> [--repo R]` and `git merge <branch>` when that PR or branch belongs to an option of a design round recorded by
// `design-round-lint.mjs check` (state/design-round-receipts.json) and either no pick is recorded yet (`design-round-lint.mjs pick <round> --option X --words "..."`)
// or the option is not the picked one. Only the picked option's pr/branch may merge, and only after Zac's pick is recorded.
// Gaps (stated, not hidden): `gh api .../merge`, the GitHub web button and auto-merge set from another session are not seen by this hook.
// Fail-open on any error. Off: env DESIGN_ROUND_MERGE_GUARD=off. Warn only: =warn. Home override for tests: DESIGN_ROUND_HOME.
// Log: <home>/.claude/state/design-round-guard.jsonl. Test: node --test ~/.claude/scripts/tests/design-round-lint.test.mjs
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const home = () => process.env.DESIGN_ROUND_HOME || os.homedir();
const logFile = () => path.join(home(), ".claude", "state", "design-round-guard.jsonl");
function log(o) { try { fs.mkdirSync(path.dirname(logFile()), { recursive: true }); fs.appendFileSync(logFile(), JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n"); } catch { /* ignore */ } }
function receipts() { try { return JSON.parse(fs.readFileSync(path.join(home(), ".claude", "state", "design-round-receipts.json"), "utf8")).rounds || {}; } catch { return {}; } }

function prRef(v) {
  const s = String(v == null ? "" : v).trim();
  let m = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(s); if (m) return { repo: m[1].toLowerCase(), n: Number(m[2]) };
  m = /^([^/\s#]+\/[^/\s#]+)#(\d+)$/.exec(s); if (m) return { repo: m[1].toLowerCase(), n: Number(m[2]) };
  m = /^#?(\d+)$/.exec(s); if (m) return { repo: null, n: Number(m[1]) };
  return null;
}
const tokens = (seg) => (seg.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((t) => t.replace(/^["']|["']$/g, ""));
function cwdRepo(cwd) {
  try { const r = spawnSync("git", ["config", "--get", "remote.origin.url"], { cwd: cwd || process.cwd(), encoding: "utf8", timeout: 5000 }); const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(r.stdout || ""); return m ? m[1].toLowerCase() : null; } catch { return null; }
}

/** Pure: merge targets named by a shell command: [{kind:"pr", ref, repo}|{kind:"branch", name}]. */
function mergeTargets(command) {
  const out = [];
  for (const seg of String(command || "").split(/&&|\|\||[;|\n]/)) {
    const t = tokens(seg.trim());
    const i = t.findIndex((x) => x === "gh" || x === "git");
    if (i < 0) continue;
    const rest = t.slice(i);
    if (rest[0] === "gh" && rest[1] === "pr" && rest[2] === "merge") {
      let repo = null; const args = [];
      for (let k = 3; k < rest.length; k++) { if (rest[k] === "--repo" || rest[k] === "-R") { repo = (rest[++k] || "").toLowerCase(); continue; } if (rest[k].startsWith("-")) continue; args.push(rest[k]); }
      if (!args.length) out.push({ kind: "current", repo });
      for (const a of args) { const r = prRef(a); out.push(r ? { kind: "pr", ref: r, repo } : { kind: "branch", name: a.replace(/^origin\//, ""), repo }); }
    } else if (rest[0] === "git") {
      const mi = rest.indexOf("merge"); if (mi < 0 || mi > 4) continue;
      for (const a of rest.slice(mi + 1)) { if (a.startsWith("-")) continue; out.push({ kind: "branch", name: a.replace(/^origin\//, ""), repo: null }); }
    }
  }
  return out;
}

/** Pure-ish: {deny, reason}. cwd resolves the repo of a bare `gh pr merge 285`. */
function decide(input) {
  if (!/^(Bash|PowerShell)$/.test(input.tool_name || "")) return { deny: false };
  const cmd = (input.tool_input || {}).command;
  if (!cmd || !/\bmerge\b/.test(cmd)) return { deny: false };
  const targets = mergeTargets(cmd);
  if (!targets.length) return { deny: false };
  const rounds = Object.values(receipts());
  if (!rounds.length) return { deny: false };
  let here; // lazy
  const hits = [];
  for (const t of targets) {
    for (const r of rounds) for (const [oid, o] of Object.entries(r.options || {})) {
      let match = false;
      if (t.kind === "branch") match = !!o.branch && o.branch === t.name;
      else if (t.kind === "pr" && o.pr) {
        if (o.pr.n !== t.ref.n) match = false;
        else {
          const want = t.ref.repo || t.repo || (here === undefined ? (here = cwdRepo(input.cwd)) : here);
          match = !o.pr.repo || !want || o.pr.repo === want;
        }
      }
      if (!match) continue;
      const picked = r.pick && r.pick.option === oid;
      if (!picked) hits.push({ round: r.roundId, option: oid, state: r.pick ? `Zac picked ${r.pick.option}, not ${oid}` : "no pick recorded yet" });
    }
  }
  if (!hits.length) return { deny: false };
  const reason = "Design round (Zac 2026-12-30: \"nothing merged before my pick\"): this merge is blocked.\n- " + hits.map((h) => `round ${h.round} option ${h.option}: ${h.state}`).join("\n- ") +
    "\nAsk Zac to pick; then record it: `node ~/.claude/scripts/design-round-lint.mjs pick <round> --option <id> --words \"<his words>\"`. Only the picked option's pr/branch may merge. Switch: DESIGN_ROUND_MERGE_GUARD=off|warn.";
  return { deny: true, reason, hits };
}

function run(raw) {
  const mode = (process.env.DESIGN_ROUND_MERGE_GUARD || "").toLowerCase();
  if (mode === "off") return;
  const d = decide(JSON.parse(raw));
  if (d.hits) log({ deny: !!d.deny, mode: mode || "deny", hits: d.hits });
  if (!d.deny) return;
  if (mode === "warn") { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "WARN (DESIGN_ROUND_MERGE_GUARD=warn): " + d.reason } })); return; }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: d.reason } }));
}

module.exports = { decide, mergeTargets, prRef };
if (require.main === module) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => { input += d; });
  process.stdin.on("error", () => process.exit(0));
  process.stdin.on("end", () => { try { run(input); } catch { /* fail-open */ } process.exitCode = 0; });
}
