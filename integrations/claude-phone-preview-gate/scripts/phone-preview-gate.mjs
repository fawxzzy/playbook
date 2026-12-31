#!/usr/bin/env node
// phone-preview-gate: "every preview is checked at phone size and in a phone browser before Zac gets the link" (Zac 2026-12-30: the Roblox 3D
// preview got stuck loading on his iPhone and nobody had opened it in a phone browser first). Extends phone-shot.mjs (same engines, same
// emulation), preview-link.mjs `check` refuses without the receipt this writes. Skill: emulation-harness "Phone previews".
//   capture --url <page that will open> [--deliver <the link Zac gets>] [--marker <preview-...>] [--heavy] [--bound-ms 20000]
//           [--ready-selector <css>] [--ignore-error <substring> ...] [--out <dir>] [--repo <dir with node_modules>]
//        4 cells: iPhone WebKit and Chromium phone, each at 390x844@3 and 320x568@2. Per cell: domcontentloaded (never networkidle), then poll up to
//        the bound (default 20 s, max 60 s) until READY: `data-preview-ready` (a page's own declaration; "false"/"0" = not yet) or --ready-selector
//        or, undeclared, readyState complete + no visible spinner/"Loading" text + visible content. 3D / WebGL / canvas pages (auto-detected, or
//        --heavy) must also have a canvas that DREW (not one colour). At the bound: still loading / blank / spinner = FAIL (exit 3).
//        Any console error, page error, HTTP >= 400 or failed request = FAIL. Writes PNGs and ~/.claude/state/phone-previews/<id>.json.
//   looked --receipt <id|file> --observed "<40+ chars: what the phone-size pages showed>"     (after you READ every PNG; hashes must match)
//   phone-row --receipt <id|file> --id <row-id> --project <p> [--title t]     (heavy pages: adds the Phone Checks row, prints the ArtifactData write)
//   verdict --url <deliver link> [--marker m] [--phone-row id]                (what `preview-link.mjs check` will say; exit 0 ok, 4 refused)
//   show --receipt <id|file>
// Exit: 0 ok, 1 usage, 2 launch error, 3 a cell failed, 4 refused. Kill switch: PHONE_PREVIEW_GATE=off|warn. Test: scripts/tests/phone-preview-gate.test.mjs.
// Honest limit: emulation is not a real iPhone. A heavy page gets the word "EMULATED ONLY" and a Phone Checks row; nothing here proves a person looked.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, dirname, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./lib/pw.mjs";
import { launchEngine, IOS_UA } from "./phone-shot.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const L = createRequire(import.meta.url)(join(HERE, "lib", "phone-preview-lib.cjs"));
export const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs inside the page. Pure reads: what a person would see on this screen right now. */
export function probe(sel) {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && parseFloat(s.opacity || "1") > 0.05; };
  const flag = document.querySelector("[data-preview-ready]");
  const declared = flag ? String(flag.getAttribute("data-preview-ready")).toLowerCase() : null;
  const bySel = sel ? [...document.querySelectorAll(sel)].some(vis) : false;
  const spin = [...document.querySelectorAll('[aria-busy="true"],[data-loading]:not([data-loading="false"]),progress,[role="progressbar"],.spinner,.loader,.loading,[class*="spinner"],[class*="loading"],[class*="loader"]')].filter(vis);
  const loadingText = [...document.querySelectorAll("body *")].filter((e) => e.children.length === 0 && /^\s*(?:still\s+)?(?:loading|please wait|preparing|initiali[sz]ing)\b[^a-z]{0,12}$/i.test(e.textContent || "") && vis(e));
  const canv = [...document.querySelectorAll("canvas")].filter(vis).map((c) => { const r = c.getBoundingClientRect(); return Math.round(r.width) * Math.round(r.height); });
  const media = [...document.querySelectorAll("img,video,svg")].filter(vis).length;
  const text = (document.body && document.body.innerText || "").trim().length;
  const gl = window.__pvGl || { n: 0, failed: 0 };
  const srcs = [...document.scripts].map((s) => s.src || "").join(" ");
  const heavyDom = document.querySelectorAll("model-viewer,a-scene,[src$='.glb'],[src$='.gltf']").length;
  return { readyState: document.readyState, declared, bySel, spinCount: spin.length, spinSample: spin.slice(0, 2).map((e) => (e.className && String(e.className).slice(0, 40)) || e.tagName).join(","), loadingText: loadingText.slice(0, 1).map((e) => e.textContent.trim().slice(0, 30)).join(""), canvases: canv.length, media, text, glN: gl.n, glFailed: gl.failed, heavyHint: heavyDom > 0 || /three(\.min)?\.js|babylon|playcanvas|\.glb|\.gltf|webgl|model-viewer|aframe/i.test(srcs) };
}

/** Pure. Given a probe result, is the page ready, and if not why not. `canvasDrew` is null until measured. */
export function judge(s, { heavy = false, hasSelector = false, canvasDrew = null } = {}) {
  if (!s) return { ready: false, why: "the page could not be read (navigation in progress or crashed)" };
  if (s.declared === "false" || s.declared === "0" || s.declared === "no") return { ready: false, why: "the page says data-preview-ready=false (still not ready)" };
  const isHeavy = heavy || s.glN > 0 || s.heavyHint;
  const drewOk = !isHeavy || s.canvases === 0 || canvasDrew === true;
  if (s.declared !== null || (hasSelector && s.bySel)) {
    if (!drewOk) return { ready: false, why: canvasDrew === null ? "canvas not measured yet" : "a canvas is on screen but nothing was drawn on it (one flat colour)" };
    return { ready: true, by: s.declared !== null ? "data-preview-ready" : "ready-selector" };
  }
  if (hasSelector) return { ready: false, why: "the --ready-selector element never became visible" };
  if (s.readyState !== "complete") return { ready: false, why: `document.readyState is "${s.readyState}": a resource never finished loading` };
  if (s.spinCount > 0) return { ready: false, why: `a loading indicator is still visible (${s.spinSample})` };
  if (s.loadingText) return { ready: false, why: `still showing "${s.loadingText}"` };
  if (isHeavy && s.canvases === 0) return { ready: false, why: "a heavy (3D/WebGL) page with no visible canvas and no data-preview-ready: add data-preview-ready when the scene is drawn" };
  if (!drewOk) return { ready: false, why: canvasDrew === null ? "canvas not measured yet" : "a canvas is on screen but nothing was drawn on it (one flat colour)" };
  if (s.text === 0 && s.media === 0 && s.canvases === 0) return { ready: false, why: "blank page (no visible text, image or canvas)" };
  return { ready: true, by: isHeavy ? "canvas-drew" : "settled" };
}

/** Phone contexts: WebKit = iPhone preset (or the house iOS UA), Chromium = Android Chrome UA; both touch, at the cell's size. */
export function cellContext(pw, cell) {
  const view = { viewport: { width: cell.width, height: cell.height }, deviceScaleFactor: cell.dpr, hasTouch: true };
  if (cell.engine === "webkit") { const p = pw.devices && pw.devices["iPhone 15 Pro"]; return p ? { ...p, ...view } : { ...view, userAgent: IOS_UA }; }
  return { ...view, isMobile: true, userAgent: ANDROID_UA };
}

const GL_INIT = () => {
  window.__pvGl = { n: 0, failed: 0 };
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, ...a) { const r = orig.call(this, t, ...a); if (/webgl/i.test(String(t))) { window.__pvGl.n++; if (!r) window.__pvGl.failed++; } return r; };
};

async function canvasDrew(ctx, page) {
  try {
    const png = await page.locator("canvas").first().screenshot({ type: "png", timeout: 5000 });
    const probePage = await ctx.newPage();
    const n = await probePage.evaluate(async (b64) => { const im = new Image(); im.src = "data:image/png;base64," + b64; await im.decode(); const c = document.createElement("canvas"); c.width = 48; c.height = 48; const g = c.getContext("2d"); g.drawImage(im, 0, 0, 48, 48); const d = g.getImageData(0, 0, 48, 48).data; const set = new Set(); for (let i = 0; i < d.length; i += 4) set.add((d[i] >> 4) + "," + (d[i + 1] >> 4) + "," + (d[i + 2] >> 4)); return set.size; }, png.toString("base64"));
    await probePage.close();
    return n > 3;
  } catch { return false; }
}

async function runCell(pw, browsers, cell, o, shotFile) {
  if (!browsers.has(cell.engine)) browsers.set(cell.engine, await launchEngine(pw, cell.engine, true));
  const ctx = await browsers.get(cell.engine).newContext(cellContext(pw, cell));
  await ctx.addInitScript(GL_INIT);
  const page = await ctx.newPage();
  const errors = []; const ignore = (m) => o.ignoreErrors.some((s) => m.includes(s));
  const add = (m) => { m = String(m).slice(0, 140); if (!ignore(m)) errors.push(m); };
  page.on("pageerror", (e) => add(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon\.ico/.test((m.location() || {}).url || "")) add(`console: ${m.text()}`); }); // a missing favicon is not a page error (other 4xx/5xx are caught by the response handler too)
  page.on("response", (r) => { if (r.status() >= 400 && !/favicon\.ico/.test(r.url())) add(`HTTP ${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`); });
  page.on("requestfailed", (r) => { const f = r.failure(); if (f && !/ABORTED|aborted|cancel/i.test(f.errorText) && !/favicon\.ico/.test(r.url())) add(`requestfailed ${r.url().replace(/^https?:\/\/[^/]+/, "")} ${f.errorText}`); });
  const t0 = Date.now(); let markerSeen = !o.marker; let state = null; let verdict = { ready: false, why: "never loaded" }; let drew = null;
  try {
    const resp = await page.goto(o.url, { waitUntil: "domcontentloaded", timeout: o.boundMs });
    if (o.marker && resp) { try { markerSeen = (await resp.text()).includes(o.marker); } catch { /* redirect body */ } }
  } catch (e) { verdict = { ready: false, why: `goto: ${String(e.message).split("\n")[0].slice(0, 100)}` }; }
  if (!verdict.why.startsWith("goto")) {
    while (Date.now() - t0 <= o.boundMs) {
      state = await page.evaluate(probe, o.readySelector).catch(() => null);
      const heavy = o.heavy || (state && (state.glN > 0 || state.heavyHint));
      if (heavy && state && state.canvases > 0 && drew !== true) drew = await canvasDrew(ctx, page);
      verdict = judge(state, { heavy: o.heavy, hasSelector: !!o.readySelector, canvasDrew: drew });
      if (verdict.ready) { await sleep(400); const again = judge(await page.evaluate(probe, o.readySelector).catch(() => null), { heavy: o.heavy, hasSelector: !!o.readySelector, canvasDrew: drew }); if (again.ready) break; verdict = again; }
      await sleep(250);
    }
  }
  const readyMs = Date.now() - t0;
  if (o.marker && !markerSeen) { try { markerSeen = (await page.content()).includes(o.marker); } catch { /* gone */ } }
  await page.screenshot({ path: shotFile, scale: "css" }).catch(() => {});
  const gl = state ? { used: state.glN > 0, failed: state.glFailed > 0 } : { used: false, failed: false };
  const heavySeen = !!(o.heavy || (state && (state.glN > 0 || state.heavyHint)));
  await ctx.close();
  const why = !verdict.ready ? `NOT READY after ${o.boundMs} ms: ${verdict.why}${gl.failed ? "; WebGL context could not be created in this engine" : ""}` : (errors.length ? `console/page errors: ${errors.slice(0, 3).join(" | ")}` : (o.marker && !markerSeen ? `the loaded page does not contain marker ${o.marker}` : "ok"));
  const ok = verdict.ready && errors.length === 0 && (!o.marker || markerSeen);
  let shotSha = null; try { shotSha = L.sha256File(shotFile); } catch { /* none */ }
  return { id: cell.id, engine: cell.engine, width: cell.width, height: cell.height, dpr: cell.dpr, ok, why, readyBy: verdict.ready ? verdict.by : null, readyMs, consoleErrors: errors.slice(0, 5), gl, heavySeen, markerSeen, shot: shotFile, shotSha };
}

export async function capture(o, deps = {}) {
  const pw = deps.pw || loadPlaywright({ repo: o.repo });
  const id = `pp-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
  const out = o.out || join("C:\\ATLAS\\tmp\\phone-preview", id);
  mkdirSync(out, { recursive: true });
  const browsers = new Map(); const cells = [];
  try { for (const cell of L.MATRIX) cells.push(await runCell(pw, browsers, cell, o, join(out, `${cell.id}.png`))); }
  finally { for (const b of browsers.values()) await b.close().catch(() => {}); }
  const heavy = !!(o.heavy || cells.some((c) => c.heavySeen));
  const rec = { schema: L.SCHEMA, id, at: new Date().toISOString(), url: o.url, deliver: o.deliver || o.url, marker: o.marker || null, heavy, boundMs: o.boundMs, ignoredErrors: o.ignoreErrors, status: cells.every((c) => c.ok) ? "pass" : "fail", playwright: pw.version, cells, looked: null, phoneRow: null };
  mkdirSync(L.receiptDir(), { recursive: true });
  writeFileSync(join(L.receiptDir(), `${id}.json`), JSON.stringify(rec, null, 1));
  return rec;
}

export function parseCapture(argv) {
  const o = { url: null, deliver: null, marker: null, heavy: false, boundMs: L.DEFAULT_BOUND_MS, readySelector: null, ignoreErrors: [], out: null, repo: null, errors: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const next = () => argv[++i];
    if (a === "--url") o.url = next(); else if (a === "--deliver") o.deliver = next(); else if (a === "--marker") o.marker = next();
    else if (a === "--heavy") o.heavy = true; else if (a === "--bound-ms") o.boundMs = Number(next()); else if (a === "--ready-selector") o.readySelector = next();
    else if (a === "--ignore-error") o.ignoreErrors.push(next()); else if (a === "--out") o.out = next(); else if (a === "--repo") o.repo = next();
    else o.errors.push(`unknown arg ${a}`);
  }
  if (!o.url || !/^https?:\/\//i.test(o.url)) o.errors.push("--url <http(s) page that will open> is required");
  if (o.deliver && !/^https?:\/\//i.test(o.deliver)) o.errors.push("--deliver must be http(s)");
  const local = (() => { try { const h = new URL(o.url).hostname; return L.hostOf(o.url) === "localhost" || /^(127\.|10\.|192\.168\.|0\.0\.0\.0)/.test(h) || /\.localhost$/.test(h); } catch { return false; } })();
  if (o.url && local && !o.deliver) o.errors.push("--url is a local address: pass --deliver <the link Zac will get> so the receipt belongs to that link");
  if (!(o.boundMs >= 1000 && o.boundMs <= L.MAX_BOUND_MS)) o.errors.push(`--bound-ms must be 1000..${L.MAX_BOUND_MS} (a bounded wait, never networkidle)`);
  return o;
}

function findReceiptFile(ref) {
  if (!ref) return null;
  const f = isAbsolute(ref) || /[\\/]/.test(ref) ? resolve(ref) : join(L.receiptDir(), ref.endsWith(".json") ? ref : `${ref}.json`);
  return existsSync(f) ? f : null;
}

export function lookedCmd(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const f = findReceiptFile(get("--receipt")); const obs = get("--observed");
  if (!f) { console.error("looked REFUSED: --receipt <id|file> not found"); return 4; }
  const r = JSON.parse(readFileSync(f, "utf8"));
  if (r.status !== "pass") { console.error("looked REFUSED: the capture failed; there is nothing to attest. Fix the page and capture again."); return 4; }
  if (!obs || obs.startsWith("--") || obs.length < 40) { console.error("looked REFUSED: --observed needs 40+ characters of what the phone-size pages showed (layout, content, anything cut off at 320 wide)."); return 4; }
  for (const c of r.cells) { let sha = null; try { sha = L.sha256File(c.shot); } catch { /* gone */ } if (sha !== c.shotSha) { console.error(`looked REFUSED: screenshot ${c.shot} is missing or changed since the capture`); return 4; } }
  r.looked = { at: new Date().toISOString(), observed: obs.slice(0, 600), shots: r.cells.map((c) => c.shotSha) };
  writeFileSync(f, JSON.stringify(r, null, 1));
  console.log(`LOOKED ${r.id}: ${r.cells.length} cells attested${r.heavy ? "; HEAVY page: still needs a Phone Checks row (phone-row) and the word EMULATED ONLY" : ""}`);
  return 0;
}

export async function phoneRowCmd(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const f = findReceiptFile(get("--receipt")); const id = get("--id"); const project = get("--project");
  if (!f || !id || !project) { console.error("usage: phone-row --receipt <id|file> --id <row-id> --project <project> [--title <t>]"); return 1; }
  const r = JSON.parse(readFileSync(f, "utf8"));
  const pc = await import("./phone-checks.mjs");
  const link = r.deliver || r.url;
  const op = pc.add(process.env.PHONE_CHECKS_HOME || join(homedir(), ".claude"), { id, project, title: get("--title") || `Preview loads on your iPhone (${r.marker || new URL(link).hostname})`, steps: [`Open ${link} in Safari on your iPhone.`, `Wait up to ${Math.round(r.boundMs / 1000)} seconds for the page to finish loading.`], expect: "The page finishes loading (no endless spinner, no blank screen) and works with a thumb.", url: /^https:\/\//.test(link) ? link : "", mode: "browser", build: r.marker || r.id });
  r.phoneRow = { id }; writeFileSync(f, JSON.stringify(r, null, 1));
  console.log(`phone row "${id}" added to the local mirror. Send it to the Phone Checks page: ArtifactData ${JSON.stringify(op)}\nThen pass --phone-row ${id} to preview-link.mjs check, and say EMULATED ONLY with the link.`);
  return 0;
}

export function verdictCmd(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const g = L.gateFor({ url: get("--url"), marker: get("--marker"), receiptFile: findReceiptFile(get("--receipt")), phoneRowId: get("--phone-row") });
  console.log(g.ok ? `OK: ${g.why}${g.word ? `\nWORD: ${g.word}` : ""}` : `REFUSED: ${g.why}`);
  return g.ok ? 0 : 4;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "capture") {
    const o = parseCapture(rest);
    if (o.errors.length) { console.error(o.errors.join("\n") + "\nusage: phone-preview-gate.mjs capture --url <u> [--deliver <link>] [--marker <m>] [--heavy] [--bound-ms 20000] [--ready-selector <css>] [--ignore-error <s>]"); process.exit(1); }
    let rec; try { rec = await capture(o); } catch (e) { console.error(`[phone-preview-gate] launch/capture error: ${e.message}`); process.exit(2); }
    for (const c of rec.cells) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.id.padEnd(13)} ${c.engine} ${c.width}x${c.height}@${c.dpr} ready=${c.readyBy || "no"} ${c.readyMs} ms  ${c.ok ? "" : c.why}\n     ${c.shot}`);
    console.log(rec.status === "pass" ? `[phone-preview-gate] PASS ${rec.id}${rec.heavy ? " (HEAVY page: EMULATED ONLY, add a Phone Checks row: phone-row)" : ""}. Now READ every PNG above, then: looked --receipt ${rec.id} --observed "<what you saw>"` : `[phone-preview-gate] FAIL ${rec.id}: ${rec.cells.filter((c) => !c.ok).length} of ${rec.cells.length} cells did not load cleanly inside ${rec.boundMs} ms. This link must NOT be sent. Read the PNG of a failed cell to see what a phone would see.`);
    process.exit(rec.status === "pass" ? 0 : 3);
  }
  if (cmd === "looked") process.exit(lookedCmd(rest));
  if (cmd === "phone-row") process.exit(await phoneRowCmd(rest));
  if (cmd === "verdict") process.exit(verdictCmd(rest));
  if (cmd === "show") { const f = findReceiptFile(rest[rest.indexOf("--receipt") + 1]); if (!f) { console.error("not found"); process.exit(1); } console.log(readFileSync(f, "utf8")); process.exit(0); }
  console.error("usage: phone-preview-gate.mjs capture|looked|phone-row|verdict|show (see the header of this file)"); process.exit(1);
}
const isMain = process.argv[1] && resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase();
if (isMain) main();
