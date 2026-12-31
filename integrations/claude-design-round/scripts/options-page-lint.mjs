#!/usr/bin/env node
// options-page-lint: static + headless-render checks for an options page (skill `options-page`). Run before sending ANY link.
//   node options-page-lint.mjs <page.html> [--url http://127.0.0.1:PORT/<page>] [--port N] [--repo <git dir>] [--fetch]
//        [--out <dir>] [--no-render] [--no-structure|--structure-only] [--json] [--pixel-min 0.001]
//   (picks/decision pages with tap answers use picks-page-lint.mjs instead; skill `options-page` item 13)
//   Without --url the page is served from its own folder with a STUB app for every other path (shell behaviour only; the
//   pixel-difference check is then UNVERIFIED because a stub differs by construction). With --url it drives the real served page.
//   --port N   a tunnel is up for that port (state file) => a missing/expired expiresAt is a FAIL, not a WARN
//   --repo D   compare CONFIG.build.mainSha with D's origin/main (add --fetch to `git fetch origin main` first)
// Exit 0 = no FAIL. Each line: PASS | FAIL | WARN | UNVERIFIED, the check, and the exact decision/option.
// Checks: CONFIG found; exactly one recommended per decision; Today option (A, empty lab query); coverage stated ('closed' set or "M of N candidates, why the rest are absent");
//   level-zone-coverage (2026-12-11: a decision whose frames set previewLevel must be judged across >= 3 level zones incl. a level <= 30; CONFIG.zones / levelParam, or levelAxis:false + levelAxisReason);
//   build facts (main sha + production stamp);
//   expiresAt valid (+ future when a tunnel is up); frame URL carries a fixed seed/level; no SVG/canvas mock, one real-app iframe;
//   machine-readable pick block; render: no-hash load = recommended, hash override, expiry state, tap targets >= 44 css px at 390x844 and 320x568
//   (bar, details open, pill), frame+bar fit the viewport, no console errors, option pairs render visibly different (pixel diff);
//   structure-differ (design-round, 2026-12-30; needs --url): every option pair differs in layout, menus, HUD or screen structure, not just colour/typography/copy.
// Playwright is found, never installed: see lib/pw.mjs (--repo-node <dir with node_modules> to point at one).
import { readFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, basename, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import http from "node:http";
import { loadPlaywright, launch } from "./lib/pw.mjs";
import { captureSignature, pairFindings } from "./lib/structure-signature.mjs";

const SEED_RE = /(^|[?&])(seed|mazeSeed|previewLevel|level|lv|fixture|scenario)=/;
const out = []; // {status, check, detail}
const add = (status, check, detail = "") => out.push({ status, check, detail });

export function extractConfig(html) {
  const m = /\/\/ =====\s*CONFIG[^\n]*\n([\s\S]*?)\/\/ =====\s*end CONFIG/.exec(html);
  if (!m) return null;
  try { return vm.runInNewContext(m[1] + "\n;CONFIG", {}, { timeout: 2000 }); } catch (e) { return { __error: String(e.message) }; }
}

/** One shape for both shells: [{name, options:[{id,name,q,recommended,marker}], rec:'none'|id|null, requires, needsQuick, base, levels}] */
export function decisionsOf(cfg) {
  const markers = (o) => /\(my pick\)/i.test(String(o.name || ""));
  const mk = (name, options, extra = {}) => ({ name, options: options.map((o) => ({ ...o, marker: markers(o) })), ...extra });
  if (Array.isArray(cfg.scenarios) && cfg.scenarios[0] && Array.isArray(cfg.scenarios[0].options)) {
    return { kind: "multi", decisions: cfg.scenarios.map((s) => mk(s.name, s.options, { none: s.recommended === "none", requires: s.requires, needsQuick: s.needsQuick, base: s.base, levels: s.levels, coverage: s.coverage, frames: Array.isArray(s.levels) && s.levels.length ? s.levels.map((l) => ({ label: l.label, base: l.base, judged: l.judged })) : null, frameBase: s.base, levelAxis: s.levelAxis, levelAxisReason: s.levelAxisReason })) };
  }
  if (Array.isArray(cfg.options)) return { kind: "single", decisions: [mk(cfg.title || "options", cfg.options, { none: cfg.recommended === "none", frames: Array.isArray(cfg.scenarios) && cfg.scenarios.length ? cfg.scenarios.map((s) => ({ label: s.name, base: s.q, judged: s.judged })) : null, frameBase: cfg.urlTemplate, levelAxis: cfg.levelAxis, levelAxisReason: cfg.levelAxisReason })] };
  return null;
}
export const expectedDefault = (d) => { const r = d.options.find((o) => o.recommended === true) || d.options.find((o) => o.marker); return (r || d.options[0]).id; };

/** Coverage statement (Zac 2026-12-10, route lab: "why are we picking just one? why are we not figuring out all of the possible designs
 *  we could do and gauging their complexity?"). A page says whether its options are the WHOLE design space or a sample of it:
 *    coverage: 'closed'                                   the options ARE every candidate (a taste call: a colour, a copy line, a placement)
 *    coverage: { shown, total, note }                     a sample: how many candidates exist, how many are here, WHY the rest are not
 *  Page-level `cfg.coverage`, or per decision (`scenario.coverage`, multi shell) which wins. Missing = FAIL, so the question is answered every time.
 *  Pure: returns [{status, check, detail}] so it can be unit-tested without a browser. */
export function coverageFindings(cfg, shape) {
  const res = [];
  const fail = (detail) => res.push({ status: "FAIL", check: "coverage-stated", detail });
  shape.decisions.forEach((d, i) => {
    const label = `decision ${i + 1} "${d.name}"`;
    const own = d.coverage !== undefined && d.coverage !== null;
    const c = own ? d.coverage : cfg.coverage;
    if (c === undefined || c === null) return fail(`${label}: no coverage declared. Set CONFIG.coverage = 'closed' (these options ARE every candidate: a taste call) or { shown, total, note } (a sample: how many candidates exist and why the rest are not on this page). Map the whole design space first when the request was to design or think something through.`);
    if (c === "closed") return res.push({ status: "PASS", check: "coverage-stated", detail: `${label}: closed set (the options are every candidate)` });
    if (typeof c !== "object" || Array.isArray(c)) return fail(`${label}: coverage must be 'closed' or { shown, total, note }, got ${JSON.stringify(c)}`);
    const { shown, total, note } = c;
    if (!Number.isInteger(shown) || !Number.isInteger(total) || shown < 1 || total < shown) return fail(`${label}: coverage { shown: ${JSON.stringify(shown)}, total: ${JSON.stringify(total)} } needs whole numbers with 1 <= shown <= total`);
    if (shown < total && String(note || "").trim().length < 30) return fail(`${label}: ${shown} of ${total} candidates shown but no reason for the other ${total - shown}: write coverage.note (>= 30 chars: why they are not on this page, where the full atlas lives)`);
    res.push({ status: "PASS", check: "coverage-stated", detail: `${label}: ${shown} of ${total} candidate designs shown` });
    if ((own || shape.kind === "single") && shown !== d.options.length) res.push({ status: "WARN", check: "coverage-stated", detail: `${label}: coverage says ${shown} shown but the decision has ${d.options.length} options (fine if one option is a variant of another candidate; otherwise fix the number)` });
  });
  return res;
}

/** Judged range = where users are (Zac 2026-12-11, coins page: "why do i only see 800 and 900 like were missing so many level zones").
 *  A decision whose frames set a level (previewLevel=N) was judged on L800 and L999 only, because an earlier pass hunted for the levels where
 *  the options differ most. Mazer's median player is on level 13 and nobody is past L200. The frames must come from the USER distribution.
 *  Default zone table = Mazer's; a project with another axis sets CONFIG.zones = [{ name, min, max }, ...] (last max may be null = open end)
 *  and CONFIG.levelParam (the query key, default previewLevel; a string or an array).
 *  Rule: the declared frame levels span >= 3 zones (or all of them when the table is shorter) and include a level in the first two zones (Mazer: <= 30).
 *  A decision that does not vary by level says so: levelAxis: false + levelAxisReason (>= 30 chars). No waiver for the Mazer zones themselves. */
export const MAZER_ZONES = [
  { name: "Z1", min: 1, max: 10 }, { name: "Z2", min: 11, max: 30 }, { name: "Z3", min: 31, max: 100 },
  { name: "Z4", min: 101, max: 300 }, { name: "Z5", min: 301, max: null },
];
export const MIN_ZONES_SPANNED = 3;
export const zonesOf = (cfg) => (Array.isArray(cfg && cfg.zones) && cfg.zones.length >= 2 ? cfg.zones : MAZER_ZONES).map((z) => ({ name: String(z.name), min: Number(z.min), max: z.max == null ? Infinity : Number(z.max) }));
export const zoneOfLevel = (n, zones) => (zones.find((z) => n >= z.min && n <= z.max) || (n < zones[0].min ? zones[0] : zones[zones.length - 1])).name;
/** The last zone name that still counts as "early" (where the players are): the second zone of the table (Mazer: Z2, level <= 30). */
export const earlyLimit = (zones) => zones[1].max;
const paramsOf = (cfg) => { const p = cfg && cfg.levelParam; return Array.isArray(p) && p.length ? p.map(String) : [typeof p === "string" && p ? p : "previewLevel"]; };
/** The level a frame URL / query fragment sets, or null. */
export function levelOfQuery(text, params = ["previewLevel"]) {
  const q = String(text || ""); const cut = q.indexOf("?"); const sp = new URLSearchParams(cut >= 0 ? q.slice(cut + 1) : q);
  for (const k of params) { if (sp.has(k)) { const n = Number(sp.get(k)); if (Number.isFinite(n)) return n; } }
  return null;
}
/** [{label, level|null, zone|null, judged}] for one decision. A frame without its own level inherits the page base / urlTemplate level (the shell merges them). */
export function frameLevels(cfg, d) {
  const params = paramsOf(cfg); const zones = zonesOf(cfg);
  const inherit = d.kind === "single" ? levelOfQuery(d.frameBase, params) : (levelOfQuery(d.frameBase, params) ?? levelOfQuery(cfg.base, params));
  const frames = d.frames && d.frames.length ? d.frames : [{ label: "the one frame", base: "" }];
  return frames.map((f) => { const lv = levelOfQuery(f.base, params) ?? inherit; return { label: f.label, level: lv, zone: lv == null ? null : zoneOfLevel(lv, zones), judged: f.judged }; });
}
/** Pure, unit-testable: a levels[].base is query text ("seed=4&previewLevel=6"), never a path ("/?seed=4..."). With the "/?" prefix the shell
 *  reads the first key as "/?seed", so the frame's seed is silently dropped and every level shares the page base's seed (2026-12-12, tile
 *  colour options: "Per run" showed the same colour at every level and matched "Difficulty band" at L97). */
export function levelBaseFindings(shape) {
  const res = [];
  shape.decisions.forEach((d, i) => {
    const bad = (d.frames || []).filter((f) => /^\s*[/?]/.test(String(f.base || "")));
    if (bad.length) res.push({ status: "FAIL", check: "level-base-format", detail: `decision ${i + 1} "${d.name}": levels[].base must be query text without a leading "/?" (use "seed=4&previewLevel=6"); the shell reads "/?seed" as one key and drops the seed. Offending frames: ${bad.map((f) => f.label).join(", ")}` });
  });
  return res;
}

/** Pure, unit-testable: [{status, check:'level-zone-coverage', detail}] per decision. */
export function levelZoneFindings(cfg, shape) {
  const res = []; const zones = zonesOf(cfg); const need = Math.min(MIN_ZONES_SPANNED, zones.length); const early = earlyLimit(zones);
  const add2 = (status, detail) => res.push({ status, check: "level-zone-coverage", detail });
  shape.decisions.forEach((d, i) => {
    const label = `decision ${i + 1} "${d.name}"`;
    const dd = { ...d, kind: shape.kind };
    const optOut = d.levelAxis === false || (shape.kind === "single" && cfg.levelAxis === false);
    const reason = String((d.levelAxis === false ? d.levelAxisReason : cfg.levelAxisReason) || "").trim();
    if (optOut) {
      if (reason.length < 30) return add2("FAIL", `${label}: levelAxis:false needs levelAxisReason of at least 30 chars saying why the decision does not vary by level (got ${reason.length}). Otherwise judge it across the level zones.`);
      return add2("PASS", `${label}: levelAxis:false, not level-dependent (${reason})`);
    }
    let fr; try { fr = frameLevels(cfg, dd); } catch (e) { return add2("UNVERIFIED", `${label}: frame levels not readable from CONFIG (${String(e.message).split("\n")[0]}); a computed CONFIG.base cannot be judged statically, so declare levels[] or levelAxis:false`); }
    if (!fr.some((f) => f.level != null)) return add2("PASS", `${label}: no frame sets ${paramsOf(cfg).join("/")}, not level-dependent (n/a)`);
    if (fr.some((f) => f.level == null)) return add2("FAIL", `${label}: some frames set a level and some do not (${fr.map((f) => `${f.label}: ${f.level == null ? "no level" : "L" + f.level}`).join("; ")}); give every frame a level`);
    const levels = fr.map((f) => f.level); const spanned = [...new Set(fr.map((f) => f.zone))];
    const table = zones.map((z) => `${z.name} ${z.min}-${z.max === Infinity ? "+" : z.max}`).join(", ");
    const why = `frames are chosen from where players are (Mazer: median level 13, nobody past L200), never where the options differ most`;
    const have = `declared ${levels.map((n) => "L" + n).join(", ")} = ${spanned.length} of ${zones.length} zones (${spanned.join(", ")}); zones: ${table}`;
    if (spanned.length < need) return add2("FAIL", `${label}: ${have}. Need >= ${need} zones. ${why}. If the options are not distinguishable where players are, that is the finding: merge or drop them. Or set levelAxis:false with a reason.`);
    if (!levels.some((n) => n <= early)) return add2("FAIL", `${label}: ${have}. No frame at level <= ${early}, where most players are. ${why}.`);
    add2("PASS", `${label}: ${have}; includes a level <= ${early}`);
  });
  return res;
}

function staticChecks(html, cfg, shape, opts) {
  const nDec = shape.decisions.length;
  // recommended
  shape.decisions.forEach((d, i) => {
    const flagged = d.options.filter((o) => o.recommended === true);
    const label = `decision ${i + 1} "${d.name}"`;
    if (flagged.length === 1 && !d.none) add("PASS", "one-recommended", `${label}: ${flagged[0].id}`);
    else if (flagged.length === 0 && d.none) add("PASS", "one-recommended", `${label}: declared none on purpose`);
    else if (flagged.length > 1) add("FAIL", "one-recommended", `${label}: ${flagged.length} options marked recommended (${flagged.map((o) => o.id).join(",")})`);
    else if (d.options.some((o) => o.marker)) add("FAIL", "one-recommended", `${label}: "(my pick)" appears only in the option NAME (${d.options.filter((o) => o.marker).map((o) => o.id).join(",")}); set recommended: true so the page opens on it`);
    else add("FAIL", "one-recommended", `${label}: no recommended option and no recommended:'none' (the page opens on ${d.options[0].id})`);
    // today
    const a = d.options[0];
    if (!a) add("FAIL", "today-option", `${label}: no options`);
    else if (a.q) add("FAIL", "today-option", `${label}: first option ${a.id} has a lab query "${a.q}" (Today must add nothing: it is production)`);
    else if (!/today|live|current|production|none|stays|keep/i.test(String(a.name || "") + " " + String(a.short || ""))) add("WARN", "today-option", `${label}: option ${a.id} "${a.name}" has an empty query but does not say it is Today/live`);
    else add("PASS", "today-option", `${label}: ${a.id} "${a.name}" empty query`);
    // structure
    const ids = d.options.map((o) => o.id);
    if (new Set(ids).size !== ids.length) add("FAIL", "option-ids", `${label}: duplicate option ids ${ids.join(",")}`);
    if (d.options.length < 2) add("FAIL", "option-ids", `${label}: needs at least 2 options`);
    for (const o of d.options) { if (!o.short) add("FAIL", "option-text", `${label} option ${o.id}: empty \`short\``); if (!o.full) add("FAIL", "option-text", `${label} option ${o.id}: empty \`full\``); }
    if (d.requires && !(d.requires.decision >= 1 && d.requires.decision <= nDec && Array.isArray(d.requires.options))) add("FAIL", "requires", `${label}: bad requires ${JSON.stringify(d.requires)}`);
  });
  // build facts
  const b = cfg.build || {};
  if (!/^[0-9a-f]{7,40}$/i.test(String(b.mainSha || "")) || /^0+$/.test(String(b.mainSha))) add("FAIL", "build-facts", `CONFIG.build.mainSha missing or placeholder (${JSON.stringify(b.mainSha)}): the frame must be built from CURRENT origin/main (git fetch first) and the page must say which sha`);
  else add("PASS", "build-facts", `mainSha ${b.mainSha}`);
  if (!b.prodStamp || /^unknown$/i.test(String(b.prodStamp))) add("FAIL", "build-facts", `CONFIG.build.prodStamp missing: state the production build stamp "Today" equals`);
  else add("PASS", "build-facts", `prodStamp ${b.prodStamp}`);
  if (b.mainSha && opts.repo) {
    try {
      if (opts.fetch) execFileSync("git", ["-C", opts.repo, "fetch", "origin", "main", "--quiet"], { timeout: 60000, stdio: "ignore" });
      const head = execFileSync("git", ["-C", opts.repo, "rev-parse", "origin/main"], { encoding: "utf8" }).trim();
      if (head.startsWith(String(b.mainSha).toLowerCase()) || String(b.mainSha).toLowerCase().startsWith(head.slice(0, 7))) add("PASS", "built-from-main", `origin/main ${head.slice(0, 8)}${opts.fetch ? " (fetched)" : " (local ref, not fetched)"}`);
      else add("FAIL", "built-from-main", `page says main ${b.mainSha}, origin/main is ${head.slice(0, 8)}${opts.fetch ? "" : " (local ref; add --fetch)"}: rebase the lab and refresh the page`);
    } catch (e) { add("UNVERIFIED", "built-from-main", `could not read origin/main in ${opts.repo}: ${String(e.message).split("\n")[0]}`); }
  } else if (!opts.repo) add("UNVERIFIED", "built-from-main", "pass --repo <git dir> [--fetch] to compare the page's main sha with origin/main");
  // expiry
  const tunnel = opts.tunnelUp;
  if (cfg.expiresAt == null) add(tunnel ? "FAIL" : "WARN", "expires-at", tunnel ? "a tunnel is up but expiresAt is null: the banner would claim a local preview (run options-link.mjs remake)" : "expiresAt is null (local-only preview)");
  else {
    const t = new Date(cfg.expiresAt).getTime();
    if (!/(Z|[+-]\d\d:\d\d)$/.test(String(cfg.expiresAt))) add("FAIL", "expires-at", `expiresAt "${cfg.expiresAt}" has no timezone offset`);
    else if (Number.isNaN(t)) add("FAIL", "expires-at", `expiresAt "${cfg.expiresAt}" is not a date`);
    else if (t <= Date.now()) add(tunnel ? "FAIL" : "WARN", "expires-at", `expiresAt ${cfg.expiresAt} is in the past${tunnel ? " while a tunnel is up" : ""}`);
    else add("PASS", "expires-at", `${cfg.expiresAt} (${Math.round((t - Date.now()) / 60000)} min left)`);
  }
  // seed / level
  if (cfg.seedExempt) add("WARN", "fixed-seed", `exempt: ${cfg.seedExempt}`);
  else if (shape.kind === "multi") {
    const baseHas = SEED_RE.test(String(cfg.base || ""));
    shape.decisions.forEach((d, i) => {
      const has = baseHas || SEED_RE.test(String(d.base || "")) || (Array.isArray(d.levels) && d.levels.length && d.levels.every((l) => SEED_RE.test(String(l.base || ""))));
      if (has) add("PASS", "fixed-seed", `decision ${i + 1}: frame URL carries a fixed seed/level`); else add("FAIL", "fixed-seed", `decision ${i + 1} "${d.name}": frame URL has no fixed seed/level (base "${cfg.base}"); open on a level+seed where the judged thing exists`);
    });
  } else {
    const scs = Array.isArray(cfg.scenarios) ? cfg.scenarios : [];
    const ok = SEED_RE.test(String(cfg.urlTemplate || "")) || (scs.length && scs.every((s) => SEED_RE.test(String(s.q || ""))));
    if (ok) add("PASS", "fixed-seed", "frame URL carries a fixed seed/level"); else add("FAIL", "fixed-seed", `no scenario carries a fixed seed/level (urlTemplate "${cfg.urlTemplate}")`);
  }
  // no mock
  const markup = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const mocks = (markup.match(/<(svg|canvas)\b/gi) || []).length;
  const frames = (markup.match(/<iframe\b/gi) || []).length;
  if (mocks) add("FAIL", "real-app-frame", `${mocks} <svg>/<canvas> element(s) in the page markup: the page must show the REAL app in a frame, never a redraw`); else if (frames !== 1) add("FAIL", "real-app-frame", `${frames} iframes (need exactly 1, the real app)`); else add("PASS", "real-app-frame", "one iframe, no svg/canvas mocks in the markup");
  // Mazer guard (route-lab lane 2026-12-10): tests/reset/legacy-rank-vocabulary-guard.test.ts fails on /\bskill\b/i in static entry HTML, and every Mazer options page is one
  if (/\bskill\b/i.test(html)) add("FAIL", "no-skill-word", "the page contains the word 'skill', which Mazer's legacy-rank-vocabulary-guard rejects in static entry HTML: reword it (old shell headers said 'skill `options-page`'; rebuild from the current shell)");
  else add("PASS", "no-skill-word", "no 'skill' wording (Mazer rank-vocabulary guard)");
  // star + "my pick" UI (Zac 2026-12-10: he liked the star; it must never be skipped, so the shell itself is checked)
  if (/class\s*=\s*["']star["']|className\s*=\s*["']star["']/.test(html) && /\\u2605 my pick|★ my pick/.test(html) && /id\s*=\s*["']reset["']/.test(html)) add("PASS", "star-ui", "shell draws the star chip, the '★ my pick' title and the Reset button");
  else add("FAIL", "star-ui", "shell is missing the star chip, the '★ my pick' title or the Reset button: rebuild from options-shell.html / options-shell-multi.html (never an older or hand-made shell)");
  // coverage line in the shell + the declared coverage (2026-12-10: a sample of a design space must say so)
  const mb = html.indexOf("function machineBlock");
  const mbBody = mb >= 0 ? html.slice(mb, Math.max(html.indexOf("\n}", mb), mb)) : ""; // the function body only: a later comment must not satisfy the check
  if (/id\s*=\s*["']cov["']/.test(html) && /coverage\s*:/.test(mbBody)) add("PASS", "coverage-ui", "shell shows the coverage line and puts coverage in the picks block");
  else add("FAIL", "coverage-ui", "shell has no coverage line (#cov) or does not put coverage in the picks block: rebuild from the current options-shell.html / options-shell-multi.html");
  for (const f of coverageFindings(cfg, shape)) add(f.status, f.check, f.detail);
  for (const f of levelZoneFindings(cfg, shape)) add(f.status, f.check, f.detail);
  for (const f of levelBaseFindings(shape)) add(f.status, f.check, f.detail);
  // machine block
  if (/options-picks\.v1/.test(html)) add("PASS", "machine-block", "shell emits the options-picks.v1 block"); else add("FAIL", "machine-block", "no options-picks.v1 block: old shell, copy-picks output cannot go into a lane-worker brief");
  // css tap targets (static)
  const css = (/<style[^>]*>([\s\S]*?)<\/style>/i.exec(html) || [])[1] || "";
  const bm = /(?:^|\n|\})\s*button\s*\{([^}]*)\}/.exec(css) || [];
  const mh = /min-height:\s*(\d+)px/.exec(bm[1] || ""), mw = /min-width:\s*(\d+)px/.exec(bm[1] || "");
  if (mh && mw && +mh[1] >= 44 && +mw[1] >= 44) add("PASS", "tap-css", "button min-height/min-width >= 44px"); else add("FAIL", "tap-css", `button CSS has min-height ${mh ? mh[1] : "none"} / min-width ${mw ? mw[1] : "none"} (need >= 44px)`);
}

// ---------------- render checks ----------------
const STUB = (q) => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>stub app</title><body style="margin:0;font:700 18px system-ui;color:#fff;background:hsl(${[...q].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)} 55% 28%)"><div style="padding:16px;word-break:break-all">STUB APP<br>${q.replace(/[<>]/g, "").replace(/&/g, " &amp; ")}</div>`;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
function serveStub(pageFile) {
  const root = dirname(pageFile); const name = basename(pageFile);
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      const u = new URL(req.url, "http://x"); const p = decodeURIComponent(u.pathname);
      const f = resolve(root, "." + p);
      if (p === "/" + name) { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end(readFileSync(pageFile)); }
      if (f.startsWith(root) && p !== "/" && existsSync(f) && !readdirSafe(f)) { rsp.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" }); return rsp.end(readFileSync(f)); }
      rsp.writeHead(200, { "content-type": "text/html" }); rsp.end(STUB(u.search));
    }).listen(0, "127.0.0.1", () => res({ srv, url: `http://127.0.0.1:${srv.address().port}/${name}` }));
  });
}
function readdirSafe(f) { try { readdirSync(f); return true; } catch { return false; } }

const readSel = (page) => page.evaluate(() => {
  const d = document.body.dataset; if (d.sel) return d.sel; if (d.opt) return d.opt;
  const s = document.getElementById("sums"); const m = s && s.textContent.match(/(\d+)([A-Z])/g); if (m) return m.map((x) => x.slice(-1)).join("");
  const on = document.querySelector("#opts .opt.on"); return on ? on.dataset.id : "";
});
const goto = async (page, url, hash = "") => { await page.goto("about:blank"); await page.goto(url + hash, { waitUntil: "domcontentloaded" }); await page.waitForSelector("#opts button", { timeout: 15000 }); await page.waitForTimeout(500); };

async function tapReport(page, label) {
  return page.evaluate((label) => {
    const bad = [];
    for (const el of document.querySelectorAll("button, textarea, input, select, a")) {
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      if (cs.display === "none" || cs.visibility === "hidden" || r.width === 0 || r.height === 0) continue;
      if (r.width < 43.5 || r.height < 43.5) bad.push(`${label}: "${(el.getAttribute("aria-label") || el.textContent || el.id).trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return bad;
  }, label);
}

// Per-pixel, per-channel median of several same-size PNG frames, returned as a PNG buffer (drops stars/pulses that move).
async function medianPng(ctx, pngs) {
  const hp = await ctx.newPage(); await hp.goto("about:blank");
  const b64 = await hp.evaluate(async (list) => {
    const load = (s) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = "data:image/png;base64," + s; });
    const imgs = await Promise.all(list.map(load)); const w = imgs[0].width, h = imgs[0].height;
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const c = cv.getContext("2d", { willReadFrequently: true });
    const datas = imgs.map((im) => { c.clearRect(0, 0, w, h); c.drawImage(im, 0, 0); return c.getImageData(0, 0, w, h).data; });
    const out = c.createImageData(w, h); const v = new Array(datas.length); const mid = datas.length >> 1;
    for (let i = 0; i < out.data.length; i++) { for (let k = 0; k < datas.length; k++) v[k] = datas[k][i]; v.sort((x, y) => x - y); out.data[i] = v[mid]; }
    c.putImageData(out, 0, 0); return cv.toDataURL("image/png").split(",")[1];
  }, pngs.map((p) => p.toString("base64")));
  await hp.close(); return Buffer.from(b64, "base64");
}

// ignoreHue (CONFIG.lintIgnoreHue, 2026-12-11): compare only each pixel's brightness (HSV value = max channel), so a colour that drifts
// at constant brightness (Mazer's rainbow stars and end gem keep shifting hue even under reduced motion, owner rule) is not counted.
// Stricter, never looser: options that differ ONLY in colour can no longer pass with it on.
async function diffPairs(ctx, aPng, bPng, ignoreHue = false) {
  const hp = await ctx.newPage(); await hp.goto("about:blank");
  const frac = await hp.evaluate(async ([a, b, hueBlind]) => {
    const load = (s) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = "data:image/png;base64," + s; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return 1;
    const cv = document.createElement("canvas"); cv.width = ia.width; cv.height = ia.height; const c = cv.getContext("2d", { willReadFrequently: true });
    c.drawImage(ia, 0, 0); const da = c.getImageData(0, 0, cv.width, cv.height).data; c.clearRect(0, 0, cv.width, cv.height); c.drawImage(ib, 0, 0); const db = c.getImageData(0, 0, cv.width, cv.height).data;
    let n = 0; for (let i = 0; i < da.length; i += 4) {
      const d = hueBlind ? Math.abs(Math.max(da[i], da[i + 1], da[i + 2]) - Math.max(db[i], db[i + 1], db[i + 2])) : Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
      if (d > 20) n++;
    }
    return n / (da.length / 4);
  }, [aPng.toString("base64"), bPng.toString("base64"), ignoreHue]);
  await hp.close(); return frac;
}

// Masked difference (2026-12-12, tiles page Switch-less copy PASSED): the fraction of pixels where A and B differ AND that never differ
// between any two same-option loads in `same` (the noise mask). A pixel that moves on its own (drifting colour, per-load flicker) is not
// evidence that the options differ, however large the moving area is; a small still subject (a 24 px Switch tile) still counts in full.
async function maskedDiff(ctx, aPng, bPng, same, ignoreHue = false) {
  const hp = await ctx.newPage(); await hp.goto("about:blank");
  const frac = await hp.evaluate(async ([a, b, list, hueBlind]) => {
    const load = (s) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = "data:image/png;base64," + s; });
    const imgs = await Promise.all([a, b, ...list].map(load)); const w = imgs[0].width, h = imgs[0].height;
    if (imgs.some((im) => im.width !== w || im.height !== h)) return 1;
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const c = cv.getContext("2d", { willReadFrequently: true });
    const ds = imgs.map((im) => { c.clearRect(0, 0, w, h); c.drawImage(im, 0, 0); return c.getImageData(0, 0, w, h).data; });
    const differs = (x, y, i) => (hueBlind ? Math.abs(Math.max(x[i], x[i + 1], x[i + 2]) - Math.max(y[i], y[i + 1], y[i + 2])) : Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]))) > 20;
    const noise = ds.slice(2); let n = 0;
    for (let i = 0; i < ds[0].length; i += 4) {
      if (!differs(ds[0], ds[1], i)) continue;
      let moving = false; for (let p = 0; p < noise.length && !moving; p++) for (let q = p + 1; q < noise.length; q++) if (differs(noise[p], noise[q], i)) { moving = true; break; }
      if (!moving) n++;
    }
    return n / (ds[0].length / 4);
  }, [aPng.toString("base64"), bPng.toString("base64"), same.map((p) => p.toString("base64")), ignoreHue]);
  await hp.close(); return frac;
}

async function renderChecks(url, stub, cfg, shape, opts) {
  let pw; try { pw = loadPlaywright({ repo: opts.repoNode || opts.repo }); } catch (e) { add("UNVERIFIED", "render", String(e.message).split("\n")[0]); return; }
  const browser = await launch(pw.chromium, true);
  const errors = [];
  try {
    const expected = shape.decisions.map(expectedDefault).join("");
    const others = shape.decisions.map((d) => { const e = expectedDefault(d); const o = d.options.find((x) => x.id !== e); return (o || d.options[0]).id; }).join("");
    for (const [w, h, dpr] of [[390, 844, 3], [320, 568, 2]]) {
      const tag = `${w}x${h}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push(`${tag} pageerror: ${e.message}`));
      page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${tag} console: ${m.text().slice(0, 120)}`); });
      await goto(page, url);
      const got = await readSel(page);
      if (got === expected) add("PASS", "no-hash-opens-recommended", `${tag}: opens on ${got}`); else add("FAIL", "no-hash-opens-recommended", `${tag}: no hash opens on "${got}", recommended is "${expected}"`);
      // 2026-12-12: the shell shots used to be taken on the app's splash ("Opening Mazer...", reviewers could not judge them). Wait for the frame's ready flag first.
      if (opts.out) { try { await page.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 30000 }); await page.waitForTimeout(600); } catch { add("WARN", "shell-shot-ready", `${tag}: frame never reported ready (30 s); shell shots show the loading state`); } }
      if (opts.out) { mkdirSync(opts.out, { recursive: true }); await page.screenshot({ path: join(opts.out, `${opts.name}-${tag}-default.png`) }); }
      // geometry: frame + bar = viewport
      const geo = await page.evaluate(() => { const f = document.getElementById("app").getBoundingClientRect(), b = document.getElementById("bar").getBoundingClientRect(); return { fb: f.bottom, bt: b.top, vh: innerHeight, fh: f.height, fw: f.width, bh: b.height }; });
      if (Math.abs(geo.fb - geo.bt) <= 2 || geo.fb <= geo.bt + 2) add("PASS", "frame-fits-bar", `${tag}: frame ends at ${Math.round(geo.fb)}, bar starts at ${Math.round(geo.bt)}, viewport ${geo.vh}`); else add("FAIL", "frame-fits-bar", `${tag}: frame bottom ${Math.round(geo.fb)} runs under the bar top ${Math.round(geo.bt)}`);
      if (geo.fh < 200) add("FAIL", "frame-fits-bar", `${tag}: frame is only ${Math.round(geo.fh)} px tall (iframe 150 px trap)`);
      // 2026-12-12: a landscape frame makes the Mazer app pause on "Rotate back to keep playing" (seen at 320x568: frame 320x276), so the judged thing is hidden behind a Settings panel.
      if (geo.fh <= geo.fw) add("WARN", "frame-portrait", `${tag}: frame is ${Math.round(geo.fw)}x${Math.round(geo.fh)} (not portrait) so the app shows its "Rotate back to keep playing" Settings panel instead of the maze; shrink the bar at this width`); else add("PASS", "frame-portrait", `${tag}: frame ${Math.round(geo.fw)}x${Math.round(geo.fh)} is portrait`);
      // expiry state
      const ex = await page.evaluate(() => document.body.dataset.expiry || "");
      const want = cfg.expiresAt == null ? "local" : new Date(cfg.expiresAt).getTime() > Date.now() ? "live" : "expired";
      if (!ex) add("FAIL", "expiry-banner", `${tag}: shell does not expose an expiry state (old shell)`); else if (ex === want) add("PASS", "expiry-banner", `${tag}: banner state "${ex}" matches expiresAt`); else add("FAIL", "expiry-banner", `${tag}: banner "${ex}" but expiresAt says "${want}"`);
      // title row: the option NAME may ellipsize, the "my pick" star and the "M of N designs" chip may not (2026-12-10: at 320 px "5 of 15 designs" read "5 ...")
      const cut = await page.evaluate(() => {
        const out = []; let n = 0;
        for (const el of document.querySelectorAll("#tname .mine, #tname .cov")) {
          const r = el.getBoundingClientRect(); if (r.width === 0) continue; n++;
          const par = el.parentElement, p = par.getBoundingClientRect();
          const clipsOverflow = /hidden|clip/.test(getComputedStyle(par).overflowX);
          if (r.right > p.right + 0.5 || r.right > innerWidth + 0.5 || r.left < -0.5 || (clipsOverflow && par.scrollWidth > par.clientWidth + 1)) out.push(`"${el.textContent.trim().slice(0, 24)}"`);
        }
        return { out, n };
      });
      if (cut.out.length) add("FAIL", "title-visible", `${tag}: ${cut.out.join(", ")} cut off in the title row (only the option name may ellipsize)`); else add("PASS", "title-visible", `${tag}: ${cut.n ? `${cut.n} star/coverage chip(s) fully visible in the title row` : "no star or chip shown on the opening option"}`);
      // tap targets: bar, details open, bar hidden (pill)
      let bad = await tapReport(page, "bar");
      await page.click("#mb"); await page.waitForTimeout(150);
      bad = bad.concat(await tapReport(page, "details"));
      const mb = await page.evaluate(() => { const m = document.getElementById("machine"); return m ? m.textContent : ""; });
      if (/options-picks\.v1/.test(mb)) {
        try { const j = JSON.parse(mb.replace(/^[\s\S]*?```options-picks\.v1\n/, "").replace(/\n```[\s\S]*$/, "")); if (j.picks && j.picks.length === shape.decisions.length && j.picks.every((p) => p.option && "lab" in p)) add("PASS", "machine-block", `${tag}: details panel carries a valid block (${j.picks.length} pick(s))`); else add("FAIL", "machine-block", `${tag}: block has the wrong picks`); } catch (e) { add("FAIL", "machine-block", `${tag}: block is not valid JSON (${e.message})`); }
      } else add("FAIL", "machine-block", `${tag}: details panel has no options-picks.v1 block`);
      if (opts.out) await page.screenshot({ path: join(opts.out, `${opts.name}-${tag}-details.png`) });
      await page.click("#hide"); await page.waitForTimeout(150);
      bad = bad.concat(await tapReport(page, "pill"));
      if (opts.out) await page.screenshot({ path: join(opts.out, `${opts.name}-${tag}-hidden.png`) });
      if (bad.length) add("FAIL", "tap-targets", `${tag}: ${bad.slice(0, 6).join("; ")}${bad.length > 6 ? ` (+${bad.length - 6} more)` : ""}`); else add("PASS", "tap-targets", `${tag}: every visible control >= 44 css px (bar, details, pill)`);
      // hash override (390 only)
      if (w === 390) {
        const hash = shape.kind === "single" ? `#opt=${others}&sc=0` : `#sc=0&sel=${others}`;
        await goto(page, url, hash); const g2 = await readSel(page);
        if (g2 === others) add("PASS", "hash-override", `${hash} selects ${g2}`); else add("FAIL", "hash-override", `${hash} selected "${g2}", expected "${others}"`);
      }
      await ctx.close();
    }
    if (errors.length) add("WARN", "console-errors", [...new Set(errors)].slice(0, 4).join(" | ")); else add("PASS", "console-errors", "none");
    // pixel difference between options (real app only)
    if (stub) { add("UNVERIFIED", "options-differ", "stub app: pass --url <served page> to render the real app and diff option pairs"); return; }
    // Opt-in stillness (2026-12-11, coins round 2: ~3 % of the frame kept animating, so the floor hid ~0.1-0.7 % real differences).
    // CONFIG.lintReducedMotion: render these frames with prefers-reduced-motion: reduce (stops twinkle, pulses, drift in apps that honour it).
    // CONFIG.lintIgnoreHue: compare brightness only (see diffPairs). Both only change how the lint LOOKS; identical options still FAIL.
    const still = cfg.lintReducedMotion === true; const hueBlind = cfg.lintIgnoreHue === true;
    const how = [still ? "rendered with reduced motion" : "", hueBlind ? "brightness-only compare" : ""].filter(Boolean).join(", ");
    if (how) console.error(`[options-page-lint] options-differ: ${how} (CONFIG lintReducedMotion/lintIgnoreHue)`);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: still ? "reduce" : "no-preference" });
    const page = await ctx.newPage();
    const zones = zonesOf(cfg); const lateZones = new Set(zones.slice(3).map((z) => z.name));
    for (let i = 0; i < shape.decisions.length; i++) {
      const d = shape.decisions[i]; const dlabel = `decision ${i + 1} "${d.name}"`;
      await goto(page, url, shape.kind === "single" ? "" : "#sc=0");
      if (shape.kind === "multi") {
        // satisfy what this decision depends on, then open it
        const dep = d.requires ? shape.decisions[d.requires.decision - 1] : d.needsQuick ? shape.decisions[0] : null;
        if (dep) { const di = shape.decisions.indexOf(dep); const want = d.requires ? d.requires.options[0] : (dep.options.find((o) => o.q) || dep.options[1] || dep.options[0]).id;
          if (shape.decisions.length > 1) await page.click(`#scns button[data-i="${di}"]`); await page.click(`#opts button[data-id="${want}"]`); await page.waitForTimeout(400); }
        if (shape.decisions.length > 1) await page.click(`#scns button[data-i="${i}"]`);
      }
      // 2026-12-11 (coins page: decision 2 was judged on L800 and L999 only): EVERY declared frame is rendered, not just the first, and each
      // verdict carries its zone, so a decision that differs only where nobody plays is visible. --first-frame-only keeps the old one-frame run.
      const frames = frameLevels(cfg, { ...d, kind: shape.kind });
      const frameIdx = opts.firstFrameOnly ? [0] : frames.map((_, j) => j);
      const perFrame = [];
      for (const j of frameIdx) {
        const fr = frames[j]; const multiFrame = frames.length > 1;
        if (multiFrame && j > 0) {
          if (shape.kind === "multi") await page.click(`#lvls button[data-i="${j}"]`);
          else { await page.click("#mb"); await page.click(`#chips button[data-i="${j}"]`); await page.click("#mb"); await page.waitForTimeout(300); } // single shell: the scenario chips live in the details panel; close it again so it does not cover the frame
        }
        const label = multiFrame ? `${dlabel} @ ${fr.level != null ? `L${fr.level} (${fr.zone})` : fr.label}` : dlabel;
        const shots = [];
        const capture = async (o) => {
          await page.click(`#opts button[data-id="${o.id}"]`);
          try { await page.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 30000 }); } catch { add("WARN", "options-differ", `${label} option ${o.id}: frame never reported ready (30 s); captured anyway`); }
          // Settle, then take the per-pixel MEDIAN of 5 frames (2026-12-11, tiles page: a Switch decision PASSED with no Switch in
          // the frame). 900 ms after the click the real game is still drawing its maze in and its stars drift ~3 % of the pixels
          // between frames, so raw frames differed 2-27 % whatever the option did and any real difference was buried. The median of
          // several frames drops the moving stars/pulses and keeps the static board, so only the option's own change is left.
          await page.waitForTimeout(6500);
          const sh = []; for (let t = 0; t < 5; t++) { sh.push(await page.locator("#app").screenshot()); await page.waitForTimeout(400); }
          return medianPng(ctx, sh);
        };
        for (const o of d.options) {
          shots.push({ id: o.id, png: await capture(o) });
          if (opts.out) { mkdirSync(opts.out, { recursive: true }); await page.locator("#app").screenshot({ path: join(opts.out, `${opts.name}-d${i + 1}${multiFrame ? `-f${j + 1}` : ""}-${o.id}.png`) }); }
        }
        // Null check (2026-12-11, coins round 2): the median drops motion but not a colour that drifts slowly (Mazer's rainbow stars and
        // end gem), and two loads catch it at different phases, so the SAME option reloaded differed 1.6 % and identical options passed.
        // Reload the first option and diff it against its own first capture (until 2026-12-12 a pair had to beat twice that difference).
        // 2026-12-12 (tiles page, Switch-less copy PASSED): ONE reload can land on a "quiet" load. Something that changes from one load to the
        // next (a slow colour drift, a per-load seed) then measured 0.000 % noise while every option pair, judged across loads, differed by it,
        // so identical options passed; and a fraction-vs-fraction test cannot see a small still subject next to a large moving area anyway.
        // Now: two more same-option loads back to back (three gaps: n loads, 1 load, n+1 loads apart), every pixel that differs in ANY
        // same-option gap is masked out as moving, and a pair is judged on the pixels that differ between the options and stay still
        // (maskedDiff) against the floor. `noise` (largest same-option gap) is still printed so a noisy page shows as noisy.
        const again = [await capture(d.options[0]), await capture(d.options[0])];
        const sameLoads = [shots[0].png, again[0], again[1]];
        const noise = Math.max(await diffPairs(ctx, shots[0].png, again[0], hueBlind), await diffPairs(ctx, again[0], again[1], hueBlind), await diffPairs(ctx, shots[0].png, again[1], hueBlind));
        // 2026-12-11 (tiles page): CONFIG.lintPixelMin (fraction of the frame, e.g. 0.0005) lowers the flat floor for a decision whose subject is ONE
        // small element (a 24 px Switch tile is 0.25 % of a 390x605 frame, so a 0.10 % floor demands 40 % of the tile differ). The page must say why
        // next to the key; moving pixels are masked out first, and identical options still FAIL (a Switch-less copy: tests/options-page-lint.test.mjs).
        const floor = typeof cfg.lintPixelMin === "number" && cfg.lintPixelMin > 0 && cfg.lintPixelMin < opts.pixelMin ? cfg.lintPixelMin : opts.pixelMin;
        const min = floor; const weak = []; const pairs = [];
        const nf = `same option reloaded: ${(noise * 100).toFixed(3)}%, moving pixels masked out`;
        for (let a = 0; a < shots.length; a++) for (let b = a + 1; b < shots.length; b++) { const f = await maskedDiff(ctx, shots[a].png, shots[b].png, sameLoads, hueBlind); pairs.push({ ids: `${shots[a].id}/${shots[b].id}`, f }); if (f < min) weak.push(`${shots[a].id}/${shots[b].id} ${(f * 100).toFixed(3)}%`); }
        // 2026-12-11 (coins agent): print the margin to the threshold and how many things were judged, so a PASS can be read as "by how much".
        const smallest = pairs.reduce((m, p) => (p.f < m.f ? p : m), pairs[0]);
        const margin = smallest.f - min;
        const judged = `${pairs.length} option pair${pairs.length === 1 ? "" : "s"} judged, smallest ${smallest.ids} ${(smallest.f * 100).toFixed(3)}% vs threshold ${(min * 100).toFixed(3)}% (margin ${margin >= 0 ? "+" : ""}${(margin * 100).toFixed(3)} points)${fr.judged != null ? `; ${fr.judged} judged item${fr.judged === 1 ? "" : "s"} in this frame (declared)` : "; judged items in frame: not declared (add levels[].judged: N)"}`;
        perFrame.push({ level: fr.level, zone: fr.zone, ok: !weak.length, margin, label: fr.label });
        if (weak.length) add("FAIL", "options-differ", `${label}: pairs that look the same (< ${(min * 100).toFixed(2)}% of the settled, star-free pixels differ; ${nf}${how ? `; ${how}` : ""}): ${weak.join(", ")}; ${judged}. Zac: "hard to tell what the differences are"; open on a level where the difference is large, check the thing is IN the frame at this size (390x605), or add a before/after. If the options look the same where players are, that is the finding: merge or drop them, do not move the frame to a level nobody plays`); else add("PASS", "options-differ", `${label}: all ${shots.length} options differ visibly (median of 5 settled frames each; ${nf}${how ? `; ${how}` : ""}); ${judged}`);
      }
      // per-zone roll-up for a decision judged on several level frames
      const lv = perFrame.filter((p) => p.level != null);
      if (lv.length > 1) {
        const cell = (p) => `${p.zone} L${p.level} ${p.ok ? "differ" : "SAME"} (${p.margin >= 0 ? "+" : ""}${(p.margin * 100).toFixed(2)})`;
        const line = lv.map(cell).join("; ");
        const failed = lv.filter((p) => !p.ok); const passedZones = [...new Set(lv.filter((p) => p.ok).map((p) => p.zone))];
        if (failed.length) add("FAIL", "options-differ-zones", `${dlabel}: options look the same in ${[...new Set(failed.map((p) => p.zone))].join(", ")} and differ in ${passedZones.join(", ") || "no zone"}: ${line}. A pass in the late zones does not cover the zones where players are`);
        else if (lateZones.size && passedZones.every((z) => lateZones.has(z))) add("WARN", "options-differ-zones", `${dlabel}: options differ only in ${passedZones.join(", ")} (${line}); no frame in the zones players are in`);
        else add("PASS", "options-differ-zones", `${dlabel}: options differ in every judged zone: ${line}`);
      }
    }
    await ctx.close();
  } finally { await browser.close(); }
}

// ---- structure-differ (design-round skill, Zac 2026-12-30: options came back "the same but slight diff" twice) -------------------------------
// options-differ above counts PIXELS, so a colour shift passes it. This rule is colour-blind: it renders each option at 390x844, reads the app's
// DOM boxes (layout), tree shape (screen structure), menus and HUD, plus an edge map for canvas-only apps, and FAILS a pair whose structure is the
// same (differs only in colour, typography, opacity or copy). CONFIG.structureExempt (a string of 30+ chars, Zac's words) turns that FAIL into a
// WARN for a round that is genuinely only about colour. CONFIG.structureMinAxes (default 1) raises how many axes must differ.
// Needs --url (a real served app); --no-structure skips it, --structure-only runs only it. Skill: ~/.claude/skills/design-round/SKILL.md
async function structureRender(url, stub, cfg, shape, opts) {
  if (stub) { add("UNVERIFIED", "structure-differ", "stub app: pass --url <served page> to render the real app and compare option structure"); return; }
  let pw; try { pw = loadPlaywright({ repo: opts.repoNode || opts.repo }); } catch (e) { add("UNVERIFIED", "structure-differ", String(e.message).split("\n")[0]); return; }
  const browser = await launch(pw.chromium, true);
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const page = await ctx.newPage(); const helper = await ctx.newPage();
    const exempt = typeof cfg.structureExempt === "string" ? cfg.structureExempt : null;
    const minAxes = Number.isInteger(cfg.structureMinAxes) && cfg.structureMinAxes > 0 ? cfg.structureMinAxes : 1;
    for (let i = 0; i < shape.decisions.length; i++) {
      const d = shape.decisions[i]; const dlabel = `decision ${i + 1} "${d.name}"`;
      if (d.options.length < 2) continue;
      await goto(page, url, shape.kind === "single" ? "" : "#sc=0");
      if (shape.kind === "multi") {
        const dep = d.requires ? shape.decisions[d.requires.decision - 1] : d.needsQuick ? shape.decisions[0] : null;
        if (dep) { const di = shape.decisions.indexOf(dep); const want = d.requires ? d.requires.options[0] : (dep.options.find((o) => o.q) || dep.options[1] || dep.options[0]).id;
          if (shape.decisions.length > 1) await page.click(`#scns button[data-i="${di}"]`); await page.click(`#opts button[data-id="${want}"]`); await page.waitForTimeout(400); }
        if (shape.decisions.length > 1) await page.click(`#scns button[data-i="${i}"]`);
      }
      const frames = frameLevels(cfg, { ...d, kind: shape.kind });
      const idx = opts.firstFrameOnly ? [0] : frames.map((_, j) => j);
      const sigs = new Map(d.options.map((o) => [o.id, []]));
      for (const j of idx) {
        if (frames.length > 1 && j > 0) {
          if (shape.kind === "multi") await page.click(`#lvls button[data-i="${j}"]`);
          else { await page.click("#mb"); await page.click(`#chips button[data-i="${j}"]`); await page.click("#mb"); await page.waitForTimeout(300); }
        }
        for (const o of d.options) {
          await page.click(`#opts button[data-id="${o.id}"]`);
          try { await page.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 30000 }); } catch { add("WARN", "structure-differ", `${dlabel} option ${o.id}: frame never reported ready (30 s); captured anyway`); }
          await page.waitForTimeout(1500);
          let frame = null; try { frame = await (await page.$("#app")).contentFrame(); } catch { /* none */ }
          if (!frame) { add("UNVERIFIED", "structure-differ", `${dlabel}: the #app frame is not readable (cross-origin or missing); structure not judged`); return; }
          const app = await page.$("#app");
          try { sigs.get(o.id).push(await captureSignature({ frame, shot: () => app.screenshot(), helper, settleMs: 250 })); }
          catch (e) { add("UNVERIFIED", "structure-differ", `${dlabel} option ${o.id}: structure not readable (${String(e.message).split("\n")[0]}; a cross-origin frame cannot be read)`); return; }
        }
      }
      const entries = d.options.map((o) => ({ id: o.id, sig: sigs.get(o.id) }));
      for (const r of pairFindings(entries, { check: "structure-differ", label: dlabel + (idx.length > 1 ? ` (${idx.length} frames)` : ""), exempt, minAxes })) add(r.status, r.check, r.detail);
    }
    await ctx.close();
  } finally { await browser.close(); }
}

export function tunnelUpFor(port) {
  try { const l = JSON.parse(readFileSync(join(homedir(), ".claude", "state", "preview-tunnels.json"), "utf8")); return l.some((t) => String(t.port) === String(port) && (!t.expiresAt || t.expiresAt > Date.now())); } catch { return false; }
}

async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const file = argv.find((a, i) => !a.startsWith("--") && !(i > 0 && ["--url", "--port", "--repo", "--out", "--pixel-min", "--repo-node"].includes(argv[i - 1])));
  if (!file) { console.error("usage: options-page-lint.mjs <page.html> [--url U] [--port N] [--repo D [--fetch]] [--out dir] [--no-render] [--no-structure|--structure-only] [--first-frame-only] [--json] [--pixel-min 0.001]"); return 2; }
  const pageFile = resolve(file); if (!existsSync(pageFile)) { console.error(`not found: ${pageFile}`); return 2; }
  const opts = { repo: get("--repo"), repoNode: get("--repo-node"), fetch: argv.includes("--fetch"), firstFrameOnly: argv.includes("--first-frame-only"), out: get("--out"), name: basename(pageFile, ".html"), pixelMin: Number(get("--pixel-min") || 0.001), tunnelUp: argv.includes("--tunnel-up") || (get("--port") ? tunnelUpFor(get("--port")) : false) };
  const html = readFileSync(pageFile, "utf8");
  const cfg = extractConfig(html);
  if (!cfg) { add("FAIL", "config-found", "no `// ===== CONFIG` block: this page is not built on the options-page shell (own page: no recommended default, no expiry, no machine block)"); }
  else if (cfg.__error) add("FAIL", "config-found", `CONFIG does not evaluate: ${cfg.__error}`);
  else {
    const shape = decisionsOf(cfg);
    if (!shape) add("FAIL", "config-found", "CONFIG has neither scenarios[].options (multi shell) nor options[] (single shell)");
    else {
      add("PASS", "config-found", `${shape.kind} shell, ${shape.decisions.length} decision(s)`);
      staticChecks(html, cfg, shape, opts);
      if (!argv.includes("--no-render")) {
        let stubSrv = null; let url = get("--url");
        if (!url) { stubSrv = await serveStub(pageFile); url = stubSrv.url; }
        try { if (!argv.includes("--structure-only")) await renderChecks(url, !get("--url"), cfg, shape, opts); if (!argv.includes("--no-structure")) await structureRender(url, !get("--url"), cfg, shape, opts); } catch (e) { add("FAIL", "render", `render crashed: ${String(e.message).split("\n")[0]}`); } finally { if (stubSrv) stubSrv.srv.close(); }
      }
    }
  }
  const fails = out.filter((r) => r.status === "FAIL").length;
  if (argv.includes("--json")) console.log(JSON.stringify({ file: pageFile, fails, results: out }, null, 1));
  else {
    console.log(`options-page-lint ${pageFile}`);
    for (const r of out) console.log(`${r.status.padEnd(10)} ${r.check.padEnd(26)} ${r.detail}`);
    console.log(`\n${fails} FAIL, ${out.filter((r) => r.status === "WARN").length} WARN, ${out.filter((r) => r.status === "UNVERIFIED").length} UNVERIFIED, ${out.filter((r) => r.status === "PASS").length} PASS`);
  }
  return fails ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) process.exit(await main(process.argv.slice(2)));
