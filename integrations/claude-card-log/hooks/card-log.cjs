#!/usr/bin/env node
// card-log (Zac 2026-12-30): approval-card receipts. Root cause finding: a card (AskUserQuestion) that closes before he answers leaves NO trace
// in the transcript (only 6 cards in 126 transcripts, all answered; permission prompts leave no row at all), so his words "never arrive" and the
// session carries on with its own default. This hook makes every card observable and refuses to let an unanswered one pass silently.
//   PreToolUse  AskUserQuestion : log `open` (question, option labels), keep the card in state/cards/<sid>.json, remind: options are yours,
//                                 the reply is a card answer (zac-words), a card with no answer is re-asked in text, never defaulted.
//   PostToolUse AskUserQuestion : log `answer` with elapsed time and whether the answer was free text (not an offered label) or missing
//                                 (status unanswered -> tell the session to re-ask in plain text and park the item for him). Slow = over 10 min.
//   Notification                : log `notify` (type + first 160 chars) so permission/idle prompts are at least visible after the fact.
//   UserPromptSubmit|SessionStart: a card still open (never answered) is told to the session once or twice, then marked abandoned.
// Log: state/cards.jsonl. Env CARD_LOG_HOME (tests), CARD_LOG=off, file state/cards/_off. Fail-open. Test: scripts/tests/card-log.test.mjs
const fs = require("fs");
const os = require("os");
const path = require("path");

const SLOW_MS = 10 * 60_000, TELL_MAX = 2, KEEP_MS = 24 * 3_600_000;
const home = () => process.env.CARD_LOG_HOME || path.join(os.homedir(), ".claude");
const dir = () => path.join(home(), "state", "cards");
const off = () => String(process.env.CARD_LOG || "").toLowerCase() === "off" || fs.existsSync(path.join(dir(), "_off"));
const sid8 = (s) => String(s || "").slice(0, 8);
const file = (sid) => path.join(dir(), `${String(sid || "x").replace(/[^\w-]/g, "")}.json`);
const read = (sid) => { try { return JSON.parse(fs.readFileSync(file(sid), "utf8")); } catch { return { open: {} }; } };
const write = (sid, st) => { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(file(sid), JSON.stringify(st)); };
const log = (o) => { try { fs.mkdirSync(path.join(home(), "state"), { recursive: true }); fs.appendFileSync(path.join(home(), "state", "cards.jsonl"), JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n"); } catch { /* best effort */ } };
const ctx = (event, text) => JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const short = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

/** [{question, options:[labels]}] from AskUserQuestion tool_input. */
function questionsOf(ti) {
  const qs = (ti && Array.isArray(ti.questions)) ? ti.questions : [];
  return qs.map((q) => ({ question: short(q && q.question, 300), header: short(q && q.header, 40), options: ((q && q.options) || []).map((o) => short(o && (o.label || o), 120)) }));
}
/** The result text of the tool, whatever shape the harness gives. */
function responseText(r) {
  if (r == null) return "";
  if (typeof r === "string") return r;
  if (Array.isArray(r)) return r.map(responseText).join(" ");
  if (typeof r === "object") return responseText(r.content != null ? r.content : r.text != null ? r.text : r.result != null ? r.result : JSON.stringify(r));
  return String(r);
}
/** Pairs `"question"="answer"` from a card result; [] when the card came back without an answer (declined, closed, interrupted). */
function parseAnswers(text) {
  // Answers may contain double quotes ("Yes, but "later" ok"), so split on the `"="` separators, not on quote pairs (review F1 P2).
  const t = String(text || ""), seps = [];
  for (let i = t.indexOf('"="'); i >= 0; i = t.indexOf('"="', i + 3)) seps.push(i);
  if (!seps.length) return [];
  const out = [];
  let qStart = t.indexOf('"') + 1;
  for (let k = 0; k < seps.length; k++) {
    const aStart = seps[k] + 3;
    let aEnd;
    if (k + 1 < seps.length) {
      const b2 = t.lastIndexOf('", "', seps[k + 1]);
      aEnd = b2 >= aStart ? b2 : seps[k + 1] - 1;
      out.push({ question: t.slice(qStart, seps[k]), answer: t.slice(aStart, aEnd) });
      qStart = (b2 >= aStart ? b2 + 4 : seps[k + 1]);
    } else {
      const tail = t.slice(aStart);
      const m = /"(?=\.(?:\s|$)|\s*$)(?![\s\S]*"(?=\.(?:\s|$)|\s*$))/.exec(tail);
      const stop = m ? m.index : tail.lastIndexOf('"');
      out.push({ question: t.slice(qStart, seps[k]), answer: tail.slice(0, stop >= 0 ? stop : tail.length) });
    }
  }
  return out;
}
const DECLINE = /declin|dismiss|cancel|reject|interrupt|no answer|did not answer|skipp/i;
const age = (ms) => (ms >= 3_600_000 ? Math.round(ms / 360_000) / 10 + " h" : Math.max(1, Math.round(ms / 60_000)) + " min");

/** Pure: input -> { log rows, output text } for one hook call and the state it changes. Returns {rows, out, state}. */
function handle(input, now = Date.now()) {
  const ev = input.hook_event_name, sid = input.session_id || "", tool = input.tool_name;
  const rows = []; let out = "";
  if (ev === "PreToolUse" && tool === "AskUserQuestion") {
    const questions = questionsOf(input.tool_input), st = read(sid), id = input.tool_use_id || `t${now}`;
    st.open[id] = { t: new Date(now).toISOString(), ms: now, cwd: input.cwd || "", questions, told: 0 };
    rows.push({ kind: "open", sid: sid8(sid), id, cwd: input.cwd || "", questions });
    out = ctx("PreToolUse", "CARD OPEN (logged in state/cards.jsonl). The options are your own wording, not his. What comes back is a card answer, not typed words: record it with `zac-words.mjs cite --where card:<sid>` (skill zac-words). If the card returns with no answer, re-ask in plain text and park the item for him; never carry on with a default.");
    return { rows, out, state: { sid, st } };
  }
  if (ev === "PostToolUse" && tool === "AskUserQuestion") {
    const st = read(sid), id = input.tool_use_id || "", card = st.open[id] || Object.values(st.open)[0] || null;
    const text = responseText(input.tool_response), pairs = parseAnswers(text), elapsedMs = card ? now - card.ms : null;
    const labels = new Set(((card && card.questions) || []).flatMap((q) => q.options));
    const answers = pairs.map((p) => ({ question: short(p.question, 200), answer: short(p.answer, 400), freeText: !labels.has(p.answer) }));
    const status = pairs.length ? "answered" : (String(text || "").trim() && !DECLINE.test(text) ? "unparsed" : "unanswered");   // unparsed = text arrived in a shape we do not know: keep it, never call it a yes
    const slow = elapsedMs != null && elapsedMs > SLOW_MS;
    rows.push({ kind: "answer", sid: sid8(sid), id, status, source: "card", elapsedMs, slow, answers, raw: short(text, 400), shape: pairs.length ? "" : short(text, 120) });
    if (card) delete st.open[id];
    if (status === "unanswered") out = ctx("PostToolUse", "CARD GOT NO ANSWER (" + (short(text, 120) || "empty result") + "). His words did not arrive. Do not pick a default and do not say he chose anything. Re-ask the exact question in plain text (he can type it), park the item for him: `open-work.mjs park <id> --need \"answer: <the question>\"`. Logged in state/cards.jsonl.");
    else if (slow) out = ctx("PostToolUse", "CARD ANSWERED after " + age(elapsedMs) + ". Record it as a card answer (not his typed words) with `zac-words.mjs cite --quote \"<answer>\" --where card:<sid>`; check nothing moved on while it was open.");
    return { rows, out, state: { sid, st } };
  }
  if (ev === "Notification") {
    rows.push({ kind: "notify", sid: sid8(sid), type: input.notification_type || "", message: short(input.message, 160) });
    return { rows, out: "", state: null };
  }
  if (ev === "UserPromptSubmit" || ev === "SessionStart") {
    const told = [], cwd = input.cwd || "";
    const sids = ev === "SessionStart" ? safeList() : [sid];
    for (const s of sids) {
      const st = read(s); let changed = false;
      for (const [id, c] of Object.entries(st.open || {})) {
        if (now - c.ms > KEEP_MS) { delete st.open[id]; changed = true; rows.push({ kind: "abandoned", sid: sid8(s), id, ageMs: now - c.ms }); continue; }
        if (ev === "SessionStart" && (s === sid || !c.cwd || c.cwd !== cwd)) continue;
        c.told = (c.told || 0) + 1; changed = true;
        told.push({ id, s, c });
        if (c.told >= TELL_MAX) { delete st.open[id]; rows.push({ kind: "stale", sid: sid8(s), id, ageMs: now - c.ms, told: c.told, abandoned: true }); } else rows.push({ kind: "stale", sid: sid8(s), id, ageMs: now - c.ms, told: c.told });
      }
      if (changed) { try { write(s, st); } catch { /* best effort */ } }
    }
    if (told.length) out = ctx(ev, told.map(({ c }) => "UNANSWERED CARD (opened " + c.t + ", " + age(now - c.ms) + " ago): " + c.questions.map((q) => "\"" + q.question + "\" options [" + q.options.join(" | ") + "]").join("; ")).join("\n") + "\nNothing he typed answered it. If his message answers it, cite his words with zac-words; otherwise re-ask in plain text and park the item for him. Never proceed on a default.");
    return { rows, out, state: null };
  }
  return { rows, out: "", state: null };
}
function safeList() { try { return fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { return []; } }

function run(raw) {
  const input = JSON.parse(raw);
  if (off()) return;
  const r = handle(input);
  if (r.state) write(r.state.sid, r.state.st);
  for (const row of r.rows) log(row);
  if (r.out) process.stdout.write(r.out);
}
module.exports = { handle, parseAnswers, responseText, questionsOf, SLOW_MS, TELL_MAX };
if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { try { run(raw); } catch { /* fail open */ } process.exit(0); });
}
