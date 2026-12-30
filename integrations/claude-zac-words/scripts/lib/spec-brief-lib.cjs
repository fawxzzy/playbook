// spec-brief-lib: the pure checker behind scripts/spec-brief.mjs and hooks/spec-brief-gate.cjs (Zac 2026-12-29, Mazer Daily incident:
// the spec "the same game as Endless with only Daily values tweaked" never reached the workers, who built a separate Daily core).
// A worker or reviewer brief must carry
//   ## Spec (verbatim)               Zac's own words, quoted unmodified (blockquote lines "> ..."), plus `Spec source: <file>` line(s)
//   ## Must-be-true (from the spec)  checkable statements derived 1:1 from those words
// What this can prove: the block exists, the quote is a real substring of a spec source file on disk, the checklist is non-empty and each
// item shares a content word with the quote. What it cannot prove: that the work obeys the words, or that the items are a faithful 1:1 reading.
// Escape (logged by the hook): a `## Spec (verbatim)` block whose only content is `NO-SPEC: <reason of 30+ characters>`.
const fs = require("fs");
const path = require("path");

const SPEC_RE = /^##\s+Spec\s*\(verbatim\)\s*$/im;
const MUST_RE = /^##\s+Must-be-true\s*\(from the spec\)\s*$/im;
const STOP = new Set("that this with from only have been will would should must does same like when then than into onto each every also more most some such their there they them what which while where about after before over under again just very".split(" "));

/** Normalize for substring comparison: unify quotes/dashes, collapse whitespace. Case is kept (a quote is verbatim). */
function norm(s) {
  return String(s || "")
    .replace(/^\uFEFF/, "")
    .replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-").replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ").trim();
}

/** The text of the h2 section that starts at `re`, up to the next h2 (or the end). null when absent. */
function section(text, re) {
  const m = re.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const next = rest.search(/^##\s+\S/m);
  return next < 0 ? rest : rest.slice(0, next);
}

/** Parse the Spec block: { sources[], quote, noSpec, raw }. quote = blockquote lines (and fenced block content), joined by newline. */
function parseSpec(sec) {
  const lines = String(sec || "").split(/\r?\n/);
  const sources = [], quoteLines = [];
  let noSpec = null, fenced = false;
  for (const l of lines) {
    if (/^\s*```/.test(l)) { fenced = !fenced; continue; }
    const src = /^\s*(?:[-*]\s*)?Spec sources?\s*:\s*(.+?)\s*$/i.exec(l);
    if (!fenced && src) { for (const p of src[1].split(/\s*;\s*/)) if (p) sources.push(p.replace(/^`|`$/g, "")); continue; }
    const ns = /^\s*NO-SPEC\s*:\s*(.+?)\s*$/i.exec(l);
    if (!fenced && ns) { noSpec = ns[1]; continue; }
    if (fenced) { quoteLines.push(l); continue; }
    const q = /^\s*>\s?(.*)$/.exec(l);
    if (q) quoteLines.push(q[1]);
  }
  return { sources, quote: quoteLines.join("\n").trim(), noSpec, raw: sec };
}

/** Quote fragments to verify: split on a standalone ellipsis ([...] or ...) so a long spec can be quoted in pieces. */
function fragments(quote) {
  return String(quote).split(/\s*(?:\[\s*(?:\.\.\.|\u2026)\s*\]|\.\.\.|\u2026)\s*/).map(norm).filter((f) => f.length >= 8);
}

/** Must-be-true items: "- ..." / "* ..." / "1. ..." lines, "[ ]" / "[x]" box stripped. */
function parseMust(sec) {
  const items = [];
  for (const l of String(sec || "").split(/\r?\n/)) {
    const m = /^\s*(?:[-*]|\d+[.)])\s+(?:\[[ xX]\]\s*)?(.+?)\s*$/.exec(l);
    if (m) items.push(m[1]);
  }
  return items;
}

let _zw = null;
const ZW = () => _zw || (_zw = require(path.join(__dirname, "..", "zac-words-lib.cjs")));
const words = (s) => new Set((String(s).toLowerCase().match(/[a-z][a-z0-9'-]{3,}/g) || []).filter((w) => !STOP.has(w)));

/**
 * Check a brief. opts: { readFile(path)->string|null, allowUnsourced:boolean, cwd }.
 * Returns { ok, noSpec, problems[], notes[], quote, sources[], items[] }.
 */
function checkBrief(text, opts = {}) {
  const readFile = opts.readFile || ((p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } });
  const problems = [], notes = [];
  const specSec = section(text, SPEC_RE);
  const mustSec = section(text, MUST_RE);
  const res = { ok: false, noSpec: null, problems, notes, quote: "", sources: [], items: [] };
  if (specSec === null) problems.push("missing `## Spec (verbatim)` block (Zac's own words, quoted unmodified)");
  if (mustSec === null) problems.push("missing `## Must-be-true (from the spec)` checklist");
  if (specSec !== null) {
    const spec = parseSpec(specSec);
    res.quote = spec.quote; res.sources = spec.sources; res.noSpec = spec.noSpec;
    if (spec.noSpec !== null) {
      if (spec.noSpec.length < 30) problems.push("`NO-SPEC:` needs a reason of 30+ characters (what the lane's authority is instead of Zac's words)");
      else if (spec.quote) problems.push("`NO-SPEC:` and a quote in the same block: pick one");
    } else if (!spec.quote) problems.push("`## Spec (verbatim)` is empty: quote Zac's words as `> ...` lines");
    else if (/<[^>\n]*(paste|zac|spec|words|quote)[^>\n]*>/i.test(spec.quote)) problems.push("`## Spec (verbatim)` still holds the template placeholder");
    else {
      const frs = fragments(spec.quote);
      if (!frs.length) problems.push("quote is too short to verify (each fragment needs 8+ characters)");
      const srcs = [];
      for (const p of spec.sources) {
        const abs = path.isAbsolute(p) ? p : path.resolve(opts.cwd || process.cwd(), p);
        const body = readFile(abs);
        if (body === null) problems.push(`spec source not readable: ${p}`); else srcs.push({ p, body: norm(body), raw: body });
      }
      for (const p of (opts.sources || [])) { const body = readFile(p); if (body === null) problems.push(`spec source not readable: ${p}`); else srcs.push({ p, body: norm(body), raw: body }); }
      if (!srcs.length && !spec.sources.length && !(opts.sources || []).length) {
        if (opts.allowUnsourced) notes.push("no `Spec source:` file: quote NOT verified against anything (UNVERIFIED)");
        else problems.push("no `Spec source: <file>` line: the quote cannot be checked against a real file (save Zac's words to a file and cite it)");
      } else if (srcs.length) {
        for (const sr of srcs) {
          // Zac 2026-12-30: a source is his typed words only if sealed by `spec-brief.mjs save --where` (re-verified against the transcript here).
          const st = ZW().specStatus(sr.raw);
          if (st.state === "failed") problems.push(`spec source ${path.basename(sr.p)} no longer matches Zac's typed words: ${st.problems.join("; ")}`);
          else if (st.state === "unverified-marked") { if (opts.allowUnsourced) notes.push(`spec source ${path.basename(sr.p)} is ${st.note} (UNVERIFIED)`); else problems.push(`spec source ${path.basename(sr.p)} is ${st.note}: not Zac's typed words`); }
          else if (st.state === "unreceipted") { if (opts.requireReceipt) problems.push(`spec source ${path.basename(sr.p)} has no zac-words receipt (save it with spec-brief.mjs save --where <sid>:L<n>)`); else notes.push(`spec source ${path.basename(sr.p)} has no zac-words receipt: its words are not verified as typed by Zac`); }
        }
        for (const f of frs) if (!srcs.some((s) => s.body.includes(f))) problems.push(`quote is not a substring of any spec source (paraphrase or typo): "${f.slice(0, 90)}${f.length > 90 ? "..." : ""}"`);
      }
    }
  }
  if (mustSec !== null) {
    res.items = parseMust(mustSec);
    if (!res.items.length) problems.push("`## Must-be-true (from the spec)` has no checklist items");
    const qw = words(res.quote);
    for (const it of res.items) {
      if (/<[^>\n]+>/.test(it) && /<(statement|item|checkable|from the spec)[^>]*>/i.test(it)) problems.push(`must-be-true item is still the template placeholder: ${it.slice(0, 60)}`);
      else if (it.length < 8) problems.push(`must-be-true item too short to check: "${it}"`);
      else if (res.quote && res.noSpec === null) {
        const iw = words(it);
        if (![...iw].some((w) => qw.has(w))) problems.push(`must-be-true item shares no word with the quote (not derived from it): "${it.slice(0, 80)}"`);
      }
    }
  }
  res.ok = problems.length === 0;
  return res;
}

const TEMPLATE = `## Spec (verbatim)
Spec source: <absolute path of a file holding Zac's words, e.g. C:/Users/zjhre/.claude/state/specs/<lane>.md>
> <paste Zac's own words for this task here, unmodified; one "> " line per source line; use [...] between separate fragments>

## Must-be-true (from the spec)
- [ ] <checkable statement derived 1:1 from the words above, e.g. "Daily runs on the same game as Endless; only Daily values differ">
- [ ] <one statement per distinct claim in the quote; the reviewer and the preview-check receipt verdict each line PASS / FAIL / UNVERIFIED>

## Gates (not spec)
- Process lines go HERE, never in Must-be-true: Playbook verify passes, CI green on the exact head, privacy/lint gates, no copied code, no real data. (Must-be-true is checked against Zac's words; gate lines fail that check.)
`;

/** The agent types that must carry the block (dispatch hook + docs). */
const BRIEF_AGENTS = ["lane-worker", "card-worker", "reviewer"];

module.exports = { checkBrief, parseSpec, parseMust, section, fragments, norm, TEMPLATE, BRIEF_AGENTS, SPEC_RE, MUST_RE };
