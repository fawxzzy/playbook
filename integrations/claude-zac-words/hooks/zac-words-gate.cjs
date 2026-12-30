#!/usr/bin/env node
// zac-words-gate (Zac 2026-12-30): PreToolUse. A record may say what Zac said, picked, chose or approved only with his exact typed words and
// where he typed them. Root cause of the 2026-12-29 wrong relays: a coordinator paraphrase or a card option label was written under his name
// ("Ship paused" was a coordinator-invented option; the #960 "logins only" spec was a paraphrase) and nothing compared it with the transcript.
//   Bash   : a writer command (open-work, ledger, board-sync, decisions, spec-brief, phone-checks, work-events .mjs) whose text claims a Zac
//            statement must carry an inline receipt `Zac typed: "<his words>" (<sid8>:L<line>)` that verifies against the transcript
//            (scripts/zac-words-lib.cjs). Make one: node ~/.claude/scripts/zac-words.mjs cite --quote "..." --where <sid>:L<n>
//   Write|Edit : the same check on handoff/ledger/memory/spec files, WARN only (logged), because those are long free-text files.
// Mode: env ZAC_WORDS_GATE=deny|warn|off, else file state/zac-words/_off (off), else deny for Bash and warn for Write|Edit.
// Log: state/zac-claims.jsonl. Fail-open on any hook error. Test: node --test ~/.claude/scripts/tests/zac-words.test.mjs
const fs = require("fs");
const path = require("path");
const Z = require(path.join(__dirname, "..", "scripts", "zac-words-lib.cjs"));

// A writer INVOKED at the start of a shell statement: `node <path>/<writer>.mjs <writing subcommand>`. Mentions inside heredoc bodies, quoted
// strings, echo/grep arguments and patch scripts are not invocations (the first live run of this gate refused a script that merely contained the text).
const WRITER_CALL = /(?:^|[;&|\n(]\s*|\bcd\s+[^;&|\n]+(?:&&|;)\s*)(?:node(?:\.exe)?|&)\s+(?:--\S+\s+)*["']?[^\s"';&|]*?[\\/]?(?:open-work\.mjs["']?\s+(?:add|park|begin)|spec-brief\.mjs["']?\s+save|ledger\.mjs["']?\s+(?!show\b|list\b|status\b)\w+|board-sync\.mjs["']?\s+event|decisions\.mjs["']?\s+(?!show\b|list\b)\w+|phone-checks\.mjs["']?\s+add|work-events\.mjs["']?\s+add)\b/i;
/** Drop heredoc bodies (<<'EOF' ... EOF) so text that is only DATA for another command is never read as a claim. */
function stripHeredocs(cmd) { return String(cmd || "").replace(/<<-?\s*(['"]?)([A-Za-z_][\w]*)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, ""); }
/** The text a writer would store: from the invocation to the end of the command (heredoc bodies stripped); "" when no writer is invoked. */
function writerSpan(cmd) { const c = stripHeredocs(cmd), m = WRITER_CALL.exec(c); return m ? c.slice(m.index) : ""; }
const FILE_PATH = /(?:[\\/]handoffs[\\/]|[\\/]state[\\/]specs[\\/]|[\\/]memory[\\/]|ledger|WORK-LEDGER|decisions)/i;

const home = () => Z.home();
function modeFor(tool) {
  const env = String(process.env.ZAC_WORDS_GATE || "").toLowerCase();
  if (env === "off" || env === "warn" || env === "deny") return env;
  try { if (fs.existsSync(path.join(home(), "state", "zac-words", "_off"))) return "off"; } catch { /* default */ }
  return tool === "Bash" || tool === "PowerShell" ? "deny" : "warn";
}
function log(o) { try { fs.mkdirSync(path.join(home(), "state"), { recursive: true }); fs.appendFileSync(path.join(home(), "state", "zac-claims.jsonl"), JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n"); } catch { /* best effort */ } }

/** Pure: { applies, ok, problems, claims, receipts, tool }. */
function decide(input) {
  const tool = input && input.tool_name, ti = (input && input.tool_input) || {};
  let text = "";
  if (tool === "Bash" || tool === "PowerShell") {
    const cmd = String(ti.command || "");
    text = writerSpan(cmd);
    if (!text) return { applies: false };
  } else if (tool === "Write" || tool === "Edit") {
    if (!FILE_PATH.test(String(ti.file_path || ""))) return { applies: false };
    text = String(ti.content || ti.new_string || "");
  } else return { applies: false };
  if (!text.trim()) return { applies: false };
  const r = Z.checkClaimText(text);
  return { applies: true, tool, claims: r.claims, ok: r.ok, problems: r.problems, receipts: r.receipts.length };
}

function run(raw) {
  const input = JSON.parse(raw);
  const mode = modeFor(input && input.tool_name);
  if (mode === "off") return;
  const d = decide(input);
  if (!d.applies || !d.claims) return;
  if (d.ok) { log({ tool: d.tool, result: "receipt-ok", receipts: d.receipts, sid: String(input.session_id || "").slice(0, 8) }); return; }
  log({ tool: d.tool, result: mode === "deny" ? "refused" : "warned", problems: d.problems, sid: String(input.session_id || "").slice(0, 8) });
  const msg = "Zac's-words rule (Zac 2026-12-30): this text says what Zac said, picked, chose or approved, but does not prove it.\n- " + d.problems.join("\n- ") + "\n" +
    "Fix: find his message (node ~/.claude/scripts/zac-words.mjs find \"<a few of his words>\"), then paste the receipt line that `node ~/.claude/scripts/zac-words.mjs cite --quote \"<his exact words>\" --where <sid>:L<line>` prints into the text.\n" +
    "A clicked card option is NOT his words: cite it as `--where card:<sid>:L<line>` and the receipt says so. No quote, no claim: write what YOU decided instead (\"coordinator chose X\"), never his name.";
  if (mode === "deny") process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: msg } }));
  else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "WARN (warn mode, nothing blocked): " + msg } }));
}

module.exports = { decide, modeFor, writerSpan, stripHeredocs, WRITER_CALL, FILE_PATH };
if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { try { run(raw); } catch { /* fail open */ } process.exit(0); });
}
