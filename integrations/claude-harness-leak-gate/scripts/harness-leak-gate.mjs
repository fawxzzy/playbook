#!/usr/bin/env node
// harness-leak-gate: the test harness can never reach players, and a new player must land on Home. (Zac, 2026-12-30)
//
//   node harness-leak-gate.mjs --config <harness-leak-gate.json> [--dist <dir>] [--only static|launch] [--shots <dir>] [--json]
//
// Two checks, both driven by a per-app config (schema harness-leak-gate.config.v1, see skills/harness-leak-gate/SKILL.md):
//   1. STATIC  - scan the built dist/ (or any source tree) for harness entry points that are reachable in a production build:
//                configured markers (query params, storage keys, window hooks, literals), a generic window-hook detector
//                (`__APP_TEST__`, `__APP_QA__`, `__X_HARNESS__` ...), and harness module paths (file names + sourcemap `sources`).
//   2. LAUNCH  - serve the built dist/ from a local static server, open it in WebKit iPhone emulation with FRESH storage and assert the
//                first screen is Home for a new player; then repeat once per poison (each harness query param and storage key from
//                the config, plus any explicit poison) and assert the build ignores it and still lands on Home.
//
// Exit: 0 OK | 2 FAIL (a leak or a wrong first screen) | 1 bad input (config, dist, flags) | 3 UNKNOWN (could not run a check,
// e.g. no WebKit, page never loaded, nothing to scan). FAIL beats UNKNOWN beats OK. One line per finding:
//   <OK|FAIL|UNKNOWN|ALLOWED|WAIVED|NOTE> <static|launch> <subject>: <detail>
// Nothing is installed or written outside --shots. The launch check blocks every non-local request, so a build under test can never
// reach a live backend. Emulation only: this is not a real-device check.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CONFIG_SCHEMA = "harness-leak-gate.config.v1";
export const EXIT = { OK: 0, BAD_INPUT: 1, FAIL: 2, UNKNOWN: 3 };
const DEFAULT_EXT = [".js", ".mjs", ".cjs", ".html", ".htm", ".css", ".json", ".webmanifest", ".map", ".ts", ".tsx", ".jsx"];
const KINDS = ["query-param", "storage-key", "window-hook", "module", "literal"];
// window hooks a test or QA harness leaves behind: __APP_TEST__, __APP_QA__, __X_TEST_HARNESS_SUPABASE__, __APP_E2E_STATE__ ...
export const WINDOW_HOOK_RE = /\b__[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:TEST|TESTS|TESTING|QA|HARNESS|MOCK|MOCKS|DEBUG|E2E|FIXTURE|FIXTURES)(?:_[A-Z0-9]+)*__\b/g;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".map": "application/json", ".woff2": "font/woff2", ".txt": "text/plain" };

class BadInput extends Error {}
const bad = (msg) => { throw new BadInput(msg); };
const str = (v) => typeof v === "string" && v.length > 0;

// ---------- config ---------------------------------------------------------------------------------------------------------------------
export function loadConfig(file) {
  let raw;
  try { raw = fs.readFileSync(file, "utf8").replace(/^﻿/, ""); } catch (e) { bad(`cannot read config ${file}: ${e.message}`); }
  let cfg;
  try { cfg = JSON.parse(raw); } catch (e) { bad(`config ${file} is not valid JSON: ${e.message}`); }
  return normalizeConfig(cfg, path.dirname(path.resolve(file)));
}

export function normalizeConfig(cfg, baseDir) {
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) bad("config must be a JSON object");
  if (cfg.schema !== CONFIG_SCHEMA) bad(`config.schema must be "${CONFIG_SCHEMA}"`);
  if (!str(cfg.app)) bad("config.app (app name) is required");
  const st = cfg.static ?? {};
  const markers = (st.markers ?? []).map((m, i) => {
    if (!m || !KINDS.includes(m.kind)) bad(`static.markers[${i}].kind must be one of ${KINDS.join(", ")}`);
    if (!str(m.id) || !str(m.match)) bad(`static.markers[${i}] needs id and match`);
    if (m.allowedInProd && !str(m.why)) bad(`static.markers[${i}] (${m.id}) is allowedInProd: a written reason (why) is required`);
    if (m.poison === false && !str(m.why)) bad(`static.markers[${i}] (${m.id}) waives its poison run: a written reason (why) is required`);
    return { allowedInProd: false, poison: true, why: "", ...m };
  });
  const forbiddenPaths = (st.forbiddenPaths ?? []).map((p, i) => { try { return { src: p, re: new RegExp(p) }; } catch { bad(`static.forbiddenPaths[${i}] is not a valid regex`); } });
  const ignorePaths = (st.ignorePaths ?? []).map((p, i) => { try { return new RegExp(p); } catch { bad(`static.ignorePaths[${i}] is not a valid regex`); } });
  const allowHooks = st.allowHooks ?? [];
  if (allowHooks.some((h) => typeof h !== "string" && !(h && str(h.name) && str(h.why)))) bad("static.allowHooks entries are a name string or {name, why}");
  const ln = cfg.launch ?? null;
  let launch = null;
  if (ln) {
    const shapes = (list, what) => (list ?? []).map((s, i) => {
      if (!s || !str(s.id)) bad(`launch.${what}[${i}].id is required`);
      if (!shape(s)) bad(`launch.${what}[${i}] (${s.id}) needs one of selector, text, expr, urlPath`);
      if (what === "alsoAccept" && !str(s.reason)) bad(`launch.alsoAccept[${i}] (${s.id}) needs a written reason`);
      return s;
    });
    if (!shape(ln.home ?? {})) bad("launch.home needs one of selector, text, expr, urlPath");
    launch = {
      entryPath: ln.entryPath ?? "/", device: ln.device ?? "iPhone 15", engine: ln.engine ?? "webkit", timeoutMs: Number(ln.timeoutMs ?? 15000),
      home: ln.home, alsoAccept: shapes(ln.alsoAccept, "alsoAccept"), testScreen: shapes(ln.testScreen, "testScreen"),
      forbiddenUrl: (ln.forbiddenUrl ?? []).map(String), spaFallback: ln.spaFallback !== false, derivePoisons: ln.derivePoisons !== false,
      poisons: (ln.poisons ?? []).map((p, i) => { if (!p || !str(p.id)) bad(`launch.poisons[${i}].id is required`); return p; })
    };
    if (launch.engine !== "webkit") bad('launch.engine must be "webkit" (the gate runs the iPhone emulation on WebKit)');
    if (!(launch.timeoutMs > 0)) bad("launch.timeoutMs must be a positive number");
  }
  return { app: cfg.app, baseDir, dist: cfg.dist ?? "dist", static: { markers, forbiddenPaths, ignorePaths, allowHooks, autoWindowHooks: st.autoWindowHooks !== false, scanExt: st.scanExt ?? DEFAULT_EXT }, launch };
}

const shape = (s) => str(s.selector) || str(s.text) || str(s.expr) || str(s.urlPath);

// ---------- static check ---------------------------------------------------------------------------------------------------------------
function walk(dir, ignore, out = [], root = dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const rel = path.relative(root, p).split(path.sep).join("/");
    if (ignore.some((re) => re.test(rel))) continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, ignore, out, root); else out.push({ abs: p, rel });
  }
  return out;
}

/** Pure-ish: scan a directory. Returns findings [{status, check:"static", subject, detail}] and the file count. */
export function scanStatic(dir, cfg) {
  const findings = [];
  const files = walk(dir, cfg.static.ignorePaths);
  const scan = files.filter((f) => cfg.static.scanExt.includes(path.extname(f.rel).toLowerCase()));
  if (scan.length === 0) return { files: 0, findings: [{ status: "UNKNOWN", check: "static", subject: "scan", detail: `no scannable files in ${dir} (empty or wrong dist: a scan of nothing proves nothing)` }] };
  const texts = scan.map((f) => ({ ...f, text: fs.readFileSync(f.abs, "utf8") }));
  const allowed = new Set(cfg.static.allowHooks.map((h) => (typeof h === "string" ? h : h.name)));
  const hooksSeen = new Map();

  for (const m of cfg.static.markers) {
    const hits = texts.filter((t) => t.text.includes(m.match)).map((t) => t.rel);
    if (hits.length === 0) { findings.push({ status: "OK", check: "static", subject: m.id, detail: `${m.kind} "${m.match}" not in the bundle (${scan.length} files)` }); continue; }
    const where = `${hits[0]}${hits.length > 1 ? ` (+${hits.length - 1} more)` : ""}`;
    if (m.allowedInProd) findings.push({ status: "ALLOWED", check: "static", subject: m.id, detail: `${m.kind} "${m.match}" is in ${where}: allowed, ${m.why}` });
    else findings.push({ status: "FAIL", check: "static", subject: m.id, detail: `${m.kind} "${m.match}" is reachable in the production bundle: ${where}${m.why ? ` - ${m.why}` : ""}` });
  }

  for (const t of texts) {
    if (!cfg.static.autoWindowHooks) break;
    for (const hook of t.text.match(WINDOW_HOOK_RE) ?? []) if (!hooksSeen.has(hook)) hooksSeen.set(hook, t.rel);
  }
  for (const [hook, file] of hooksSeen) {
    const configured = cfg.static.markers.some((m) => m.match === hook);
    if (configured) continue; // already reported with its own verdict
    if (allowed.has(hook)) { const h = cfg.static.allowHooks.find((x) => (typeof x === "string" ? x : x.name) === hook); findings.push({ status: "ALLOWED", check: "static", subject: `hook ${hook}`, detail: `in ${file}: allowed${typeof h === "object" ? `, ${h.why}` : ""}` }); }
    else findings.push({ status: "FAIL", check: "static", subject: `hook ${hook}`, detail: `window test/QA hook name is in the production bundle: ${file}` });
  }
  if (cfg.static.autoWindowHooks && hooksSeen.size === 0) findings.push({ status: "OK", check: "static", subject: "window-hooks", detail: `no __*_TEST|QA|HARNESS|MOCK|DEBUG|E2E|FIXTURE__ hook name in ${scan.length} files` });

  if (cfg.static.forbiddenPaths.length) {
    const paths = new Set(files.map((f) => f.rel));
    for (const t of texts) {
      if (!t.rel.endsWith(".map")) continue;
      try { for (const s of JSON.parse(t.text).sources ?? []) paths.add(String(s)); } catch { /* not a sourcemap */ }
    }
    for (const fp of cfg.static.forbiddenPaths) {
      const hit = [...paths].filter((p) => fp.re.test(p));
      if (hit.length) findings.push({ status: "FAIL", check: "static", subject: `module ${fp.src}`, detail: `harness module shipped (not tree-shaken): ${hit[0]}${hit.length > 1 ? ` (+${hit.length - 1} more)` : ""}` });
      else findings.push({ status: "OK", check: "static", subject: `module ${fp.src}`, detail: "no file or sourcemap source matches" });
    }
  }
  return { files: scan.length, findings };
}

// ---------- launch check ---------------------------------------------------------------------------------------------------------------
function serve(distDir, spaFallback) {
  const root = path.resolve(distDir);
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(root, p);
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file) && spaFallback && !path.extname(p)) file = path.join(root, "index.html");
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })); });
}

/** The poison cases: derived from the static markers (every query-param and storage-key) plus the explicit ones. */
export function poisonCases(cfg) {
  const out = [];
  const waived = [];
  if (cfg.launch.derivePoisons) {
    for (const m of cfg.static.markers) {
      if (m.kind !== "query-param" && m.kind !== "storage-key") continue;
      if (m.poison === false) { waived.push(m); continue; }
      const v = m.sample ?? "1";
      if (m.kind === "query-param") out.push({ id: `param ${m.match}=${v}`, query: `${encodeURIComponent(m.match)}=${encodeURIComponent(v)}` });
      else out.push({ id: `storage ${m.match}=${v}`, local: { [m.match]: v }, session: { [m.match]: v } });
    }
  }
  for (const p of cfg.launch.poisons) out.push(p);
  return { cases: out, waived };
}

const PREDICATE = ({ s, pathAndSearch }) => {
  try {
    if (s.selector) { const el = document.querySelector(s.selector); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
    if (s.text) return (document.body?.innerText ?? "").includes(s.text);
    if (s.expr) return Boolean(new Function(`return (${s.expr})`)());
    if (s.urlPath) return new RegExp(s.urlPath).test(pathAndSearch);
  } catch { return false; }
  return false;
};

async function loadPw() {
  try { return await (await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "lib", "pw.mjs")).href)).loadPlaywright(); }
  catch (e) { throw new Error(`Playwright not found (${String(e.message).split("\n")[0]})`); }
}

export async function runLaunch(distDir, cfg, { shotsDir = null } = {}) {
  const L = cfg.launch;
  const findings = [];
  const unknown = (subject, detail) => findings.push({ status: "UNKNOWN", check: "launch", subject, detail });
  let pw, browser, srv;
  try { pw = await loadPw(); } catch (e) { unknown("playwright", e.message); return findings; }
  const device = pw.devices?.[L.device];
  if (!device) { unknown("device", `Playwright has no device "${L.device}"`); return findings; }
  try { browser = await pw.webkit.launch({ headless: true }); } catch (e) { unknown("webkit", `cannot launch WebKit: ${String(e.message).split("\n")[0]}`); return findings; }
  try { srv = await serve(distDir, L.spaFallback); } catch (e) { await browser.close(); unknown("server", `cannot start the local server: ${e.message}`); return findings; }
  const { cases, waived } = poisonCases(cfg);
  for (const m of waived) findings.push({ status: "WAIVED", check: "launch", subject: `${m.kind} ${m.match}`, detail: `poison run skipped by the config: ${m.why}` });
  const all = [{ id: "fresh storage (new player)", fresh: true }, ...cases];
  try {
    for (const c of all) findings.push(await runCase(browser, device, srv.base, cfg, c, shotsDir));
  } finally { await browser.close(); srv.server.close(); }
  return findings;
}

async function runCase(browser, device, base, cfg, c, shotsDir) {
  const L = cfg.launch;
  const subject = c.id;
  const ctx = await browser.newContext({ ...device, serviceWorkers: "block" });
  try {
    await ctx.route("**/*", (route) => (route.request().url().startsWith(base) || /^(data|blob|about):/.test(route.request().url()) ? route.continue() : route.abort()));
    if (c.local || c.session) {
      await ctx.addInitScript(({ local, session }) => {
        try { for (const [k, v] of Object.entries(local ?? {})) localStorage.setItem(k, v); } catch { /* storage blocked */ }
        try { for (const [k, v] of Object.entries(session ?? {})) sessionStorage.setItem(k, v); } catch { /* storage blocked */ }
      }, { local: c.local, session: c.session });
    }
    const page = await ctx.newPage();
    const url = `${base}${L.entryPath}${c.query ? (L.entryPath.includes("?") ? "&" : "?") + c.query : ""}`;
    try { await page.goto(url, { waitUntil: "domcontentloaded", timeout: L.timeoutMs }); }
    catch (e) { return { status: "UNKNOWN", check: "launch", subject, detail: `page did not load: ${String(e.message).split("\n")[0]}` }; }
    const deadline = Date.now() + L.timeoutMs;
    let verdict = null;
    while (Date.now() < deadline && !verdict) {
      const state = await page.evaluate(({ shapes, pred }) => {
        const p = new Function(`return (${pred})`)();
        const pathAndSearch = location.pathname + location.search;
        return Object.fromEntries(Object.entries(shapes).map(([k, s]) => [k, p({ s, pathAndSearch })]));
      }, { shapes: { ...Object.fromEntries(L.testScreen.map((s) => [`t:${s.id}`, s])), "h:home": L.home, ...Object.fromEntries(L.alsoAccept.map((s) => [`a:${s.id}`, s])) }, pred: PREDICATE.toString() }).catch(() => null);
      if (state) {
        const t = L.testScreen.find((s) => state[`t:${s.id}`]);
        if (t) verdict = { status: "FAIL", detail: `first screen is the test screen "${t.id}", not Home` };
        else if (state["h:home"]) verdict = { status: "OK", detail: "landed on Home" };
        else { const a = L.alsoAccept.find((s) => state[`a:${s.id}`]); if (a) verdict = { status: "OK", detail: `landed on accepted alternate "${a.id}" (${a.reason}); not Home itself`, note: true }; }
      }
      if (!verdict) await page.waitForTimeout(250);
    }
    const finalUrl = page.url();
    if (shotsDir) { try { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, `${(c.fresh ? "fresh" : c.id).replace(/[^A-Za-z0-9._-]+/g, "-")}.png`) }); } catch { /* shot is best effort */ } }
    if (!verdict) return { status: "FAIL", check: "launch", subject, detail: `Home marker not seen within ${L.timeoutMs} ms (final URL ${redact(finalUrl, base)})` };
    if (c.fresh && verdict.status === "OK") {
      const bad = L.forbiddenUrl.find((f) => finalUrl.includes(f));
      if (bad) return { status: "FAIL", check: "launch", subject, detail: `a new player was sent to a harness URL (${redact(finalUrl, base)} contains "${bad}")` };
    }
    return { status: verdict.status, check: "launch", subject, detail: verdict.detail };
  } finally { await ctx.close(); }
}

const redact = (u, base) => u.replace(base, "");

// ---------- run + cli ------------------------------------------------------------------------------------------------------------------
export async function runGate({ configPath, distOverride = null, only = null, shotsDir = null }) {
  const cfg = loadConfig(configPath);
  const dist = path.resolve(distOverride ?? path.resolve(cfg.baseDir, cfg.dist));
  if (!fs.existsSync(dist) || !fs.statSync(dist).isDirectory()) bad(`dist folder not found: ${dist} (build the app first)`);
  const findings = [];
  if (only !== "launch") findings.push(...scanStatic(dist, cfg).findings);
  if (only !== "static") {
    if (!cfg.launch) findings.push({ status: "UNKNOWN", check: "launch", subject: "config", detail: "the config has no launch section: the first-launch check did not run" });
    else findings.push(...(await runLaunch(dist, cfg, { shotsDir })));
  }
  return { app: cfg.app, dist, findings, exit: exitFor(findings) };
}

export function exitFor(findings) {
  if (findings.some((f) => f.status === "FAIL")) return EXIT.FAIL;
  if (findings.some((f) => f.status === "UNKNOWN")) return EXIT.UNKNOWN;
  return EXIT.OK;
}

export function formatLine(f) { return `${f.status} ${f.check} ${f.subject}: ${f.detail}`; }

export function summary(r) {
  const n = (s) => r.findings.filter((f) => f.status === s).length;
  const word = r.exit === 0 ? "OK" : r.exit === 2 ? "FAIL" : "UNKNOWN";
  return `harness-leak-gate: ${word} app=${r.app} (${n("FAIL")} fail, ${n("UNKNOWN")} unknown, ${n("OK")} ok, ${n("ALLOWED")} allowed, ${n("WAIVED")} waived)`;
}

export function parseArgs(argv) {
  const o = { configPath: null, distOverride: null, only: null, shotsDir: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) bad(`${a} needs a value`); return argv[++i]; };
    if (a === "--config") o.configPath = next();
    else if (a === "--dist") o.distOverride = next();
    else if (a === "--only") { o.only = next(); if (!["static", "launch"].includes(o.only)) bad("--only is static or launch"); }
    else if (a === "--shots") o.shotsDir = next();
    else if (a === "--json") o.json = true;
    else bad(`unknown flag ${a}`);
  }
  if (!o.configPath) bad("--config <file> is required");
  return o;
}

export async function main(argv, io = { out: (s) => console.log(s), err: (s) => console.error(s) }) {
  try {
    const o = parseArgs(argv);
    const r = await runGate(o);
    if (o.json) io.out(JSON.stringify({ app: r.app, dist: r.dist, exit: r.exit, findings: r.findings }, null, 2));
    else { for (const f of r.findings) io.out(formatLine(f)); io.out(summary(r)); }
    return r.exit;
  } catch (e) {
    if (e instanceof BadInput) { io.err(`harness-leak-gate: bad input: ${e.message}`); return EXIT.BAD_INPUT; }
    io.err(`harness-leak-gate: UNKNOWN: ${e.stack ?? e.message}`);
    return EXIT.UNKNOWN;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main(process.argv.slice(2)));
