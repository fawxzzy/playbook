"use strict";
// zac-words: any claim about what Zac said, picked, chose or approved must quote his exact typed words and say where he said them
// (Zac 2026-12-30). Root cause of the 2026-12-29 wrong relays: a coordinator-authored paraphrase or card label was stored under his
// name ("Ship paused" was a coordinator-invented option; the "logins only" spec was a paraphrase) and nothing at the write point
// compared it with the transcript. This lib is that comparison.
//   where = <session id or 8+ hex prefix>[:L<line>]      a typed message in that session's transcript
//         = card:<session id>[:L<line>]                  an answer clicked on an AskUserQuestion card (NOT his words)
// Typed = a user-role transcript row that is not a tool result, not a hook/system/task/auto-rotate injection.
// Fails closed for a claim (no receipt, no record), open for everything else (never throws to a caller).
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = () => process.env.ZAC_WORDS_HOME || process.env.OPEN_WORK_HOME || path.join(os.homedir(), ".claude");
const SYNTH = /^\s*(?:<system-reminder>|<task-notification>|<command-|<local-command|<ide_|<user-prompt-submit-hook>|\[auto-rotate\]|Caveat:|This session is being continued|Base directory for this skill|\[Request interrupted)/i;
const MIN_QUOTE = 3;

/** One comparison form for both sides: NFKC, curly quotes and dashes flattened, whitespace collapsed, case ignored. */
function norm(s) {
  return String(s == null ? "" : s).normalize("NFKC").replace(/[‘’‛′]/g, "'").replace(/[“”„″]/g, '"').replace(/[–—−]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
}
function stripQuotes(s) { return String(s).trim().replace(/^[\s>*\-]+/, "").replace(/^["'“‘]+|["'”’]+$/g, "").trim(); }
/** A quote may elide with "..." or an ellipsis; every part must appear in the same message. */
function segments(quote) {
  return String(quote || "").split(/\s*(?:…|\.{3}|\[\.\.\.\])\s*/).map(stripQuotes).filter((x) => norm(x).length >= 1);
}
function parseWhere(where) {
  const m = /^(card:)?([0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f-]*))(?::L?(\d+))?$/i.exec(String(where || "").trim());
  return m ? { card: !!m[1], sid: m[2].toLowerCase(), line: m[3] ? Number(m[3]) : 0 } : null;
}
function transcriptFor(sid, h = home()) {
  const proj = path.join(h, "projects");
  let dirs = [];
  try { dirs = fs.readdirSync(proj, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(proj, d.name)); } catch { return null; }
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    const hit = names.find((n) => n.toLowerCase() === sid + ".jsonl") || names.find((n) => n.toLowerCase().endsWith(".jsonl") && n.toLowerCase().startsWith(sid));
    if (hit) return path.join(d, hit);
  }
  return null;
}
const textOf = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
};
const isResultOnly = (content) => Array.isArray(content) && content.length > 0 && content.every((b) => b && b.type === "tool_result");
/** Typed rows and card-answer rows of one transcript: [{line, ts, text, kind: "typed"|"card"}]. */
function rowsOf(file) {
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); } catch { return []; }
  const out = [], askIds = new Set();
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    let r; try { r = JSON.parse(lines[i]); } catch { continue; }
    if (r.type === "assistant" && Array.isArray(r.message && r.message.content)) {
      for (const b of r.message.content) if (b && b.type === "tool_use" && b.name === "AskUserQuestion") askIds.add(b.id);
      continue;
    }
    if (r.type === "queue-operation" && r.operation === "enqueue" && typeof r.content === "string" && !SYNTH.test(r.content)) { out.push({ line: i + 1, ts: r.timestamp || "", text: r.content, kind: "typed" }); continue; }
    // A message he typed WHILE a turn was running (often from the phone connector) is delivered as an attachment row, not a user row,
    // and its queue-operation row is a `remove`. Only origin.kind "human" is his; "peer" (subagent hand-backs) and "task-notification" are not.
    // Gap found 2026-12-30 (af499681:L1553): the Finance icon-v2 spec could not be cited, so it was saved without a receipt.
    if (r.type === "attachment" && r.attachment && r.attachment.type === "queued_command") {
      const a = r.attachment, p = typeof a.prompt === "string" ? a.prompt : textOf(a.prompt);
      if (a.origin && a.origin.kind === "human" && p && !SYNTH.test(p)) out.push({ line: i + 1, ts: a.timestamp || r.timestamp || "", text: p, kind: "typed" });
      continue;
    }
    if (r.type !== "user" || r.isMeta || r.isSidechain || !r.message || r.message.role !== "user") continue;
    const c = r.message.content;
    if (isResultOnly(c)) {
      for (const b of c) if (askIds.has(b.tool_use_id)) {
        const t = typeof b.content === "string" ? b.content : textOf(b.content);
        if (t) out.push({ line: i + 1, ts: r.timestamp || "", text: t, kind: "card" });
      }
      continue;
    }
    const t = textOf(c);
    if (t && !SYNTH.test(t)) out.push({ line: i + 1, ts: r.timestamp || "", text: t, kind: "typed" });
  }
  return out;
}
const hasAll = (text, segs) => { const n = norm(text); return segs.every((s) => n.includes(norm(s))); };
const sha8 = (s) => require("crypto").createHash("sha1").update(String(s)).digest("hex").slice(0, 8);

/**
 * verify({quote, where}) -> { ok, source: "typed"|"card"|"", receipt?, error? }
 * receipt = { sid, line, ts, source, quote, id } ; id is stable for (sid, line, quote).
 */
function verify({ quote, where }, h = home()) {
  try {
    const segs = segments(quote);
    if (!segs.length || norm(segs.join("")).length < MIN_QUOTE) return { ok: false, source: "", error: `--quote must be Zac's exact words (at least ${MIN_QUOTE} characters).` };
    const w = parseWhere(where);
    if (!w) return { ok: false, source: "", error: 'where must say which message: "<session id>[:L<line>]" (or "card:<session id>[:L<line>]" for a clicked card answer). Find it: node ~/.claude/scripts/zac-words.mjs find "<a few of his words>".' };
    const file = transcriptFor(w.sid, h);
    if (!file) return { ok: false, source: "", error: `no transcript for session ${w.sid} under ${path.join(h, "projects")}.` };
    const rows = rowsOf(file);
    const pool = w.line ? rows.filter((r) => r.line === w.line) : rows;
    const typed = pool.filter((r) => r.kind === "typed" && hasAll(r.text, segs));
    const mk = (r, source) => ({ ok: true, source, receipt: { sid: w.sid.slice(0, 8), line: r.line, ts: r.ts, source, quote: segs.join(" ... "), id: sha8(w.sid.slice(0, 8) + ":" + r.line + ":" + norm(segs.join(" "))) } });
    if (w.card) {
      const card = pool.filter((r) => r.kind === "card" && hasAll(r.text, segs));
      return card.length ? mk(card[card.length - 1], "card") : { ok: false, source: "", error: `no card answer containing that text at ${where}.` };
    }
    if (typed.length) return mk(typed[typed.length - 1], "typed");
    const card = pool.filter((r) => r.kind === "card" && hasAll(r.text, segs));
    if (card.length) return { ok: false, source: "card", error: `that text is only a clicked card answer (line ${card[card.length - 1].line}), not words Zac typed, and the options on a card are the session's own. Record it as a card answer (where "card:${w.sid.slice(0, 8)}:L${card[card.length - 1].line}") and say so, or quote what he typed.` };
    return { ok: false, source: "", error: w.line ? `line ${w.line} of session ${w.sid.slice(0, 8)} is not a typed message of Zac's containing that quote.` : `that quote is not in anything Zac typed in session ${w.sid.slice(0, 8)}. A paraphrase is not a quote.` };
  } catch (e) { return { ok: false, source: "", error: "zac-words: " + (e && e.message ? e.message : e) }; }
}

/** find(snippet, sid) -> typed rows of that session containing the snippet words: [{where, ts, excerpt}] newest last. */
function find(snippet, sid, h = home(), max = 8) {
  const file = transcriptFor(String(sid || "").toLowerCase(), h);
  if (!file) return [];
  const segs = segments(snippet);
  return rowsOf(file).filter((r) => r.kind === "typed" && (!segs.length || hasAll(r.text, segs))).slice(-max)
    .map((r) => ({ where: `${String(sid).slice(0, 8)}:L${r.line}`, ts: r.ts, excerpt: r.text.replace(/\s+/g, " ").slice(0, 160) }));
}
function lastTyped(sid, n = 3, h = home()) {
  const file = transcriptFor(String(sid || "").toLowerCase(), h);
  return file ? rowsOf(file).filter((r) => r.kind === "typed").slice(-n).map((r) => ({ where: `${String(sid).slice(0, 8)}:L${r.line}`, ts: r.ts, excerpt: r.text.replace(/\s+/g, " ").slice(0, 160) })) : [];
}

/**
 * claimsZac(text): does this text assert something Zac said, picked, chose, approved or wants? Free text a coordinator writes into a
 * record ("Zac picked Ship paused", "Zac 12-29 pm: logins only", "per Zac, ...") must then carry a verified quote.
 */
const CLAIM = [
  /\b(?:Zac|Fawxzzy)(?:'s)?\b[^.;\n]{0,45}?\b(?:said|says|told|asked|wrote|typed|picked|chose|chosen|selected|answered|decided|approved|confirmed|declined|rejected|wants?|wanted|prefers?|requested|ordered|agreed)\b/i,
  /\b(?:Zac|Fawxzzy)(?:'s)?\s+(?:pick|choice|answer|decision|approval|words?|call|order|instruction)\b/i,
  /\b(?:per|according to|as|like)\s+(?:Zac|Fawxzzy)\b/i,
  /\b(?:Zac|Fawxzzy)\s+\d{1,2}-\d{1,2}(?:\s*(?:am|pm))?\s*:/i,
  /\b(?:Zac|Fawxzzy)\s*:\s*["“]/i
];
function claimsZac(text) { const t = String(text || ""); return CLAIM.some((re) => re.test(t)); }

/** Short render of a receipt for records and handoffs. The gate re-reads this exact shape, so keep it stable. */
function renderReceipt(rc) {
  if (!rc) return "";
  const ts = rc.ts ? " " + rc.ts.slice(0, 16) + "Z" : "";
  return rc.source === "card"
    ? `Card answer (not his typed words): "${rc.quote}" (card:${rc.sid}:L${rc.line}${ts})`
    : `Zac typed: "${rc.quote}" (${rc.sid}:L${rc.line}${ts})`;
}
const RECEIPT_RE = /(?:Zac typed|Card answer \(not his typed words\))\s*:\s*["“]([^"”\n]{3,600})["”]\s*\(\s*((?:card:)?[0-9a-f][0-9a-f-]{7,35}(?::L\d+)?)(?:\s[^)]*)?\)/gi;
const unshell = (s) => String(s || "").replace(/\\(["'])/g, "$1");
/** Unescape the quotes a shell adds, then list the receipts inline in a text: [{quote, where}]. */
function receiptsIn(text) {
  const t = unshell(text);
  return [...t.matchAll(RECEIPT_RE)].map((m) => ({ quote: m[1], where: m[2] }));
}
/**
 * checkClaimText(text) -> { claims, ok, problems[], receipts[] }
 * A text that claims what Zac said, picked, chose or approved passes only if it carries at least one inline receipt and every receipt verifies.
 */
function checkClaimText(text, h = home()) {
  const claims = claimsZac(unshell(text));
  if (!claims) return { claims: false, ok: true, problems: [], receipts: [] };
  const rs = receiptsIn(text), problems = [], receipts = [];
  if (!rs.length) problems.push("the text claims what Zac said, picked, chose or approved but quotes nothing");
  for (const r of rs) {
    const v = verify({ quote: r.quote, where: r.where }, h);
    if (v.ok) receipts.push(v.receipt); else problems.push(`receipt "${r.quote.slice(0, 60)}" at ${r.where}: ${v.error}`);
  }
  return { claims: true, ok: problems.length === 0, problems, receipts };
}
/**
 * verifyBody(body, wheres) -> { ok, bad: [line...], used: [receipt...] }: every non-blank line of a saved spec must be a substring of
 * some typed message among `wheres` (ellipsis parts are checked separately inside one message).
 */
function verifyBody(body, wheres, h = home()) {
  const bad = [], used = new Map();
  const lines = String(body || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^\[\.\.\.\]$|^\u2026$|^<!--.*-->$/.test(l));
  for (const line of lines) {
    let hit = null;
    for (const w of wheres) { const v = verify({ quote: line, where: w }, h); if (v.ok && v.source === "typed") { hit = v.receipt; break; } }
    if (hit) used.set(hit.id, hit); else bad.push(line);
  }
  return { ok: bad.length === 0 && lines.length > 0, bad, used: [...used.values()], lines: lines.length };
}

/** Spec files (state/specs/<lane>.md): a header of `<!-- zac-words: <where> body=<sha8> -->` lines seals the saved body. */
const SPEC_RECEIPT = /^<!--\s*zac-words:\s*(\S+)\s+body=([0-9a-f]{8})\s*-->\s*$/;
const SPEC_UNVERIFIED = /^<!--\s*UNVERIFIED-SPEC:\s*(.+?)\s*-->\s*$/;
function specParts(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const wheres = [], bodyLines = [];
  let sha = "", unverified = "";
  for (const l of lines) {
    const m = SPEC_RECEIPT.exec(l.trim()), u = SPEC_UNVERIFIED.exec(l.trim());
    if (m) { wheres.push(m[1]); sha = m[2]; } else if (u) unverified = u[1]; else bodyLines.push(l);
  }
  const body = bodyLines.join("\n").trim();
  return { wheres, sha, unverified, body };
}
const bodySha = (body) => sha8(norm(body));
/** sealSpec(body, wheres) -> { ok, text, bad[] } : verify every line against the typed messages in wheres, then prepend the receipts. */
function sealSpec(body, wheres, h = home()) {
  const v = verifyBody(body, wheres, h);
  if (!v.ok) return { ok: false, text: "", bad: v.bad, error: v.lines ? "these lines are not in anything Zac typed at the given where: " + v.bad.map((b) => '"' + b.slice(0, 70) + '"').join("; ") : "the spec body is empty" };
  const sha = bodySha(body);
  const head = wheres.map((w) => "<!-- zac-words: " + w + " body=" + sha + " -->").join("\n");
  return { ok: true, text: head + "\n" + String(body).replace(/\r\n/g, "\n").trim() + "\n", bad: [] };
}
/** specStatus(text) -> { state: verified|unreceipted|unverified-marked|failed, problems[] } (re-reads the transcript, so tampering shows). */
function specStatus(text, h = home()) {
  const p = specParts(text);
  if (p.unverified) return { state: "unverified-marked", problems: [], note: "marked UNVERIFIED-SPEC: " + p.unverified };
  if (!p.wheres.length) return { state: "unreceipted", problems: [] };
  const problems = [];
  if (bodySha(p.body) !== p.sha) problems.push("the spec body was edited after it was verified (hash differs)");
  const v = verifyBody(p.body, p.wheres, h);
  if (!v.ok) problems.push(v.lines ? "lines no longer match Zac's typed words: " + v.bad.slice(0, 3).map((b) => '"' + b.slice(0, 60) + '"').join("; ") : "empty spec body");
  return { state: problems.length ? "failed" : "verified", problems };
}

module.exports = { home, norm, segments, parseWhere, transcriptFor, rowsOf, verify, find, lastTyped, claimsZac, renderReceipt, receiptsIn, checkClaimText, verifyBody, specParts, sealSpec, specStatus, bodySha, RECEIPT_RE, SYNTH };
