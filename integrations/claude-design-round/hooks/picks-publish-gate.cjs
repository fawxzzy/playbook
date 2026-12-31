#!/usr/bin/env node
// picks-publish-gate (Zac 2026-12-20: make the phone-friendly picks standard PERMANENT, enforced by code not prose).
// PreToolUse, matcher `Artifact`. When a PICKS / OPTIONS page is published (file name has pick|option|decision, or the HTML carries
// data-option / data-pick), the publish is DENIED unless:
//   1. `picks-page-lint.mjs <file> [--caps <capabilities>]` has 0 FAIL  (tap targets >= 44px, one tap selects, saved/unsaved state,
//      db save with doc id = decision id, null fallback, star, preview link, no local-only answers, default-taken = starred pick), and
//   2. the publish declares capabilities {db:{}}  (omitted = carry-forward: allowed only on an update of a file/url already approved
//      with db before, recorded in state/picks-gate.json; a first publish without capabilities is denied).
// A page that is a preview only (a still, a self-contained demo linked FROM the picks page) opts out with
//   <meta name="picks-gate" content="preview-only: <reason of 20+ characters>">
// Fail-open on any hook error (never blocks other work). Off: env PICKS_GATE=off. Warn only (nudge, no deny): PICKS_GATE=warn.
// Design-round pages (<meta name="design-round">) are also denied without a passing design-round-lint receipt: see the design-rounds block below.
// Home override for tests: PICKS_GATE_HOME. Log: <home>/.claude/state/picks-gate.jsonl. Test: node --test ~/.claude/scripts/tests/picks-publish-gate.test.mjs
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const home = () => process.env.PICKS_GATE_HOME || os.homedir();
const stateFile = () => path.join(home(), ".claude", "state", "picks-gate.json");
const logFile = () => path.join(home(), ".claude", "state", "picks-gate.jsonl");
const LINT = () => path.join(process.env.PICKS_GATE_LINT_DIR || path.join(os.homedir(), ".claude", "scripts"), "picks-page-lint.mjs");

function readState() { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch { return { approved: {} }; } }
function writeState(s) { try { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s, null, 1)); } catch { /* ignore */ } }
function log(o) { try { fs.mkdirSync(path.dirname(logFile()), { recursive: true }); fs.appendFileSync(logFile(), JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n"); } catch { /* ignore */ } }

/** Pure: is this publish a picks/options page? */
function isPicksPage(file, html) {
  if (/pick|option|decision/i.test(path.basename(file))) return true;
  return /\bdata-option\b|\bdata-pick\b/.test(html);
}
function previewOnly(html) {
  const m = /<meta\s+name=["']picks-gate["']\s+content=["']([^"']*)["']/i.exec(html);
  return !!m && /^preview-only:\s*\S[\s\S]{19,}/.test(m[1]);
}

// ---- design rounds (Zac 2026-12-30: options came back "the same but slight diff" twice) ----
// A page that carries <meta name="design-round" content="<round-id>"> (or whose file name says design-round) is the ONE comparison page of a design
// round. It may only be published when `node ~/.claude/scripts/design-round-lint.mjs check <design-round.json>` left a PASSING receipt for that id in
// <home>/.claude/state/design-round-receipts.json (every option pair differs in layout, menus, HUD or screen structure, not just colour).
// Opt-out for a page that merely mentions a round: <meta name="design-round" content="exempt: <reason of 20+ characters>">.
// Off: DESIGN_ROUND_GATE=off. Warn only: DESIGN_ROUND_GATE=warn (PICKS_GATE=off|warn also applies). Tests: picks-publish-gate.test.mjs.
const roundMode = () => (process.env.DESIGN_ROUND_GATE || "").toLowerCase();
function readReceipts() { try { return JSON.parse(fs.readFileSync(path.join(home(), ".claude", "state", "design-round-receipts.json"), "utf8")); } catch { return { rounds: {} }; } }
function roundMeta(html) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\bname\s*=\s*["']design-round["']/i.test(tag)) continue;
    const c = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return c ? (c[1] !== undefined ? c[1] : c[2]).trim() : "";
  }
  return null;
}
function roundProblems(file, html) {
  if (roundMode() === "off") return [];
  const meta = roundMeta(html);
  if (meta !== null && /^exempt:\s*\S[\s\S]{19,}/.test(meta)) return [];
  if (meta === null) {
    if (!/design[-_ ]?round/i.test(path.basename(file))) return [];
    return ["design-round comparison page has no <meta name=\"design-round\" content=\"<round-id>\">: it cannot be tied to a structure check (add the meta, or content=\"exempt: <reason, 20+ chars>\")"];
  }
  const r = (readReceipts().rounds || {})[meta];
  if (!r) return [`design round "${meta}" has no structure receipt: run \`node ~/.claude/scripts/design-round-lint.mjs check <design-round.json>\` first (options must differ in layout, menus, HUD or screen structure, not just colour)`];
  if (!r.pass) return [`design round "${meta}" FAILED the structure check (${r.fails} fail, ${r.unverified} unverified, ${r.checkedAt}): options still look "the same but slight diff". Redesign them and re-run design-round-lint.mjs check`];
  return [];
}
function roundReason(problems) {
  return "Design round (Zac 2026-12-30, skill design-round): this publish is blocked.\n- " + problems.join("\n- ") + "\nSwitch: DESIGN_ROUND_GATE=off|warn.";
}

/** Pure-ish: returns {deny:boolean, reason:string, note:string}. */
function decide(input) {
  if (input.tool_name !== "Artifact") return { deny: false };
  const ti = input.tool_input || {};
  const action = ti.action || "publish";
  if (action !== "publish" || ti.asset || ti.type_url || !ti.file_path) return { deny: false };
  const file = path.resolve(String(ti.file_path));
  if (!/\.html?$/i.test(file) || !fs.existsSync(file)) return { deny: false };
  const html = fs.readFileSync(file, "utf8");
  const picks = isPicksPage(file, html) && !previewOnly(html);
  const problems = [];
  const warns = [];
  for (const x of roundProblems(file, html)) (roundMode() === "warn" ? warns : problems).push(x);
  if (!picks && !problems.length && !warns.length) return { deny: false };
  if (!picks) {
    if (problems.length) return { deny: true, reason: roundReason(problems), file, problems };
    return { deny: false, note: "WARN (DESIGN_ROUND_GATE=warn): " + warns.join(" | "), file, warns };
  }
  const key = ti.url || file;
  const state = readState();
  const caps = ti.capabilities;
  let capsArg = [];
  if (caps === undefined) {
    const known = state.approved && (state.approved[file] || (ti.url && state.approved[ti.url]));
    if (!known && !ti.url) problems.push("first publish of a picks page without `capabilities: {db:{}}`: the page cannot save his taps (pass capabilities {db:{}} after loading the artifact-capabilities skill)");
  } else {
    capsArg = ["--caps", JSON.stringify(caps)];
    if (!caps || !caps.db) problems.push("publish declares no `db` capability: taps would not be saved (capabilities must include {db:{}})");
  }
  const r = spawnSync(process.execPath, [LINT(), file, ...capsArg], { encoding: "utf8", timeout: 60000 });
  const fails = (r.stdout || "").split(/\r?\n/).filter((l) => /^FAIL\s/.test(l));
  if (r.error || (r.status !== 0 && r.status !== 1)) return { deny: false, note: "lint did not run: " + (r.error?.message || r.stderr || r.status) };
  for (const f of fails) problems.push(f.replace(/\s+/g, " ").slice(0, 260));
  if (!problems.length) {
    if (warns.length) return { deny: false, note: "WARN (DESIGN_ROUND_GATE=warn): " + warns.join(" | "), file, warns };
    if (caps && caps.db) { state.approved = state.approved || {}; state.approved[file] = new Date().toISOString(); if (ti.url) state.approved[ti.url] = state.approved[file]; writeState(state); }
    return { deny: false, note: "picks page passed picks-page-lint (static)", file, key };
  }
  const reason = "Picks page standard (Zac 2026-12-20, skill options-page item 13; design rounds Zac 2026-12-30, skill design-round): this publish is blocked.\n- " + problems.join("\n- ") +
    "\nFix: build from ~/.claude/skills/options-page/picks-tap-snippet.html, run `node ~/.claude/scripts/picks-page-lint.mjs " + file + " --render` to 0 FAIL, publish with capabilities {db:{}}. A preview-only still opts out with <meta name=\"picks-gate\" content=\"preview-only: <reason, 20+ chars>\">.";
  return { deny: true, reason, file, problems };
}

function run(raw) {
  const mode = (process.env.PICKS_GATE || "").toLowerCase();
  if (mode === "off") return;
  const input = JSON.parse(raw);
  const d = decide(input);
  if (d.file) log({ file: d.file, deny: !!d.deny, mode: mode || "deny", roundMode: roundMode() || "deny", problems: d.problems || [], warns: d.warns || [] });
  if (!d.deny && d.warns && d.warns.length) { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: d.note } })); return; }
  if (d.deny) {
    if (mode === "warn") { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "WARN (PICKS_GATE=warn): " + d.reason } })); return; }
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: d.reason } }));
  }
}

module.exports = { decide, isPicksPage, previewOnly };
if (require.main === module) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => { input += d; });
  process.stdin.on("error", () => process.exit(0));
  process.stdin.on("end", () => { try { run(input); } catch { /* fail-open */ } process.exitCode = 0; });
}
