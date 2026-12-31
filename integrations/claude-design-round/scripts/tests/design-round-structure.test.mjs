// Contract test for the STRUCTURAL difference lint (skill `design-round`, Zac 2026-12-30: options came back "the same but slight diff" twice).
// Proves the enforcement fires: a 3-option round that differs only in colour / typography / opacity / copy FAILS `structure-differ`; a round whose
// options really change layout, menus, HUD and screen structure PASSES; the report names the axes. Red-without / green-with: the "colour-only FAILS"
// tests are the red case (options-differ, the pixel lint, PASSES the same page: see the last test), the layout fixtures are the green case.
// Run: node --test ~/.claude/scripts/tests/design-round-structure.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, launch } from "../lib/pw.mjs";
import { captureSignature, compareSignatures, pairFindings, signatureOf } from "../lib/structure-signature.mjs";
import { appHtml } from "./fixtures/design-round-app.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const LINT = join(HERE, "..", "options-page-lint.mjs");
const SHELL = readFileSync(join(HERE, "..", "..", "skills", "options-page", "options-shell.html"), "utf8");

// ---- a served page: the real single shell + a fixture app that renders ?v=<variant> -------------------------------------------------------------
function shellPage(variants, extra = "") {
  const ids = ["A", "B", "C", "D"];
  const options = variants.map((v, i) => `    { id: '${ids[i]}', name: '${v}', q: '${i === 0 ? "" : `v=${v}`}', ${i === 1 ? "recommended: true, " : ""}short: 'fixture ${v}', full: 'fixture ${v}' },`).join("\n");
  const a = SHELL.indexOf("  options: ["), b = SHELL.indexOf("  scenarios:");
  assert.ok(a > 0 && b > a, "single shell layout changed: update shellPage");
  let page = SHELL.slice(0, a) + `  options: [\n${options}\n  ],\n` + SHELL.slice(b);
  page = page.replace("coverage: null,", `coverage: 'closed', ${extra}`);
  assert.ok(page.includes("coverage: 'closed'"), "single shell layout changed: coverage line");
  return page;
}
const firstVariant = (variants) => variants[0];
function lintStructure(variants, { extra = "", args = ["--structure-only"], noUrl = false } = {}) {
  const html = shellPage(variants, extra);
  const dir = mkdtempSync(join(tmpdir(), "drs-")); const f = join(dir, "round.html"); writeFileSync(f, html);
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url.startsWith("/round.html")) return res.end(html);
    const u = new URL(req.url, "http://x"); res.end(appHtml(u.searchParams.get("v") || firstVariant(variants)));
  });
  return new Promise((done, fail) => server.listen(0, "127.0.0.1", () => {
    const a = [LINT, f, ...(noUrl ? [] : ["--url", `http://127.0.0.1:${server.address().port}/round.html`]), ...args, "--json"];
    const p = spawn(process.execPath, a, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
    const kill = setTimeout(() => p.kill(), 240000);
    p.on("close", (code) => { clearTimeout(kill); server.close(); try { done({ rows: JSON.parse(out).results, code, err }); } catch { fail(new Error(`lint printed no JSON: ${err.slice(-400)}`)); } });
  }));
}
const sd = (rows) => rows.filter((r) => r.check === "structure-differ");
const rollup = (rows) => sd(rows).filter((r) => /pair\(s\)/.test(r.detail)).pop();

// ---- RED: colour / typography / opacity / copy only FAILS --------------------------------------------------------------------------------------
test("a 3-option round that differs only in colour, font, opacity and copy FAILS structure-differ and says why", async () => {
  const { rows, code } = await lintStructure(["base", "recolor", "recolor2"]);
  const r = rollup(rows);
  assert.equal(r.status, "FAIL", JSON.stringify(sd(rows)));
  assert.match(r.detail, /SAME structure signature/);
  assert.match(r.detail, /A\/B/); assert.match(r.detail, /A\/C/); assert.match(r.detail, /B\/C/);
  assert.match(r.detail, /layout, menus, HUD or screen structure, not just colour/);
  assert.equal(code, 1, "exit code 1 on FAIL");
});

test("typography-only and a nudged HUD chip are still the SAME structure", async () => {
  const { rows } = await lintStructure(["base", "typo", "tweak"]);
  assert.equal(rollup(rows).status, "FAIL", JSON.stringify(sd(rows)));
});

// ---- GREEN: real layout / menu / HUD / structure differences PASS -----------------------------------------------------------------------------
test("a 3-option round with a bottom tab bar, a left rail and a hamburger drawer PASSES, every pair differs on 2+ axes", async () => {
  const { rows, code } = await lintStructure(["base", "layout-rail", "layout-burger"]);
  assert.deepEqual(sd(rows).filter((r) => r.status === "FAIL"), [], JSON.stringify(sd(rows)));
  const r = rollup(rows);
  assert.equal(r.status, "PASS", JSON.stringify(sd(rows)));
  assert.match(r.detail, /differ on 2\+ structural axes/);
  void code; // other static checks of the bare fixture page may FAIL; only structure-differ is judged here
  const pair = sd(rows).find((x) => /A\/B/.test(x.detail) && /per axis/.test(x.detail));
  for (const axis of ["layout", "screen structure", "menus", "HUD"]) assert.match(pair.detail, new RegExp(`differs in:[^;]*${axis}`), `per-axis report names ${axis}`);
});

test("colour ON TOP of a real layout difference is judged on the layout (still PASSES)", async () => {
  const { rows } = await lintStructure(["recolor2", "layout-rail", "layout-burger"]);
  assert.equal(rollup(rows).status, "PASS", JSON.stringify(sd(rows)));
});

// ---- the exemption is a declared, worded escape, never a silent pass ------------------------------------------------------------------------------
test("structureExempt (Zac's words, 30+ chars) turns the colour-only FAIL into a WARN that prints the declaration", async () => {
  const words = "Zac 2026-12-30: this round is only about which colour the fox gets, same screens";
  const { rows, code } = await lintStructure(["base", "recolor", "recolor2"], { extra: `structureExempt: '${words}',` });
  const r = rollup(rows);
  assert.equal(r.status, "WARN"); assert.match(r.detail, /exempt, declared: Zac 2026-12-30/);
  assert.deepEqual(sd(rows).filter((x) => x.status === "FAIL"), []);
  void code;
});

test("a token exemption (under 30 chars) does not count: still FAIL", async () => {
  const { rows } = await lintStructure(["base", "recolor"], { extra: "structureExempt: 'colours only',", args: ["--structure-only"] });
  assert.equal(rollup(rows).status, "FAIL");
});

test("structureMinAxes: 3 turns a two-axis difference into a FAIL", async () => {
  const { rows } = await lintStructure(["base", "layout-rail"], { extra: "structureMinAxes: 5," });
  assert.ok(sd(rows).some((r) => r.status === "FAIL"), JSON.stringify(sd(rows)));
});

// ---- flags and the no-app case ------------------------------------------------------------------------------------------------------------------------
test("--no-structure skips the rule; without --url it is UNVERIFIED, never a PASS", async () => {
  const off = await lintStructure(["base", "recolor"], { args: ["--no-render", "--no-structure"] });
  assert.equal(sd(off.rows).length, 0, "no structure rows with --no-structure");
  const stub = await lintStructure(["base", "recolor"], { args: ["--structure-only"], noUrl: true });
  assert.ok(sd(stub.rows).some((r) => r.status === "UNVERIFIED" && /stub app/.test(r.detail)), JSON.stringify(sd(stub.rows)));
});

// ---- the signature itself (real Chromium, 390x844) -------------------------------------------------------------------------------------------------
async function sigs(variants) {
  const pw = loadPlaywright({}); const b = await launch(pw.chromium, true);
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const page = await ctx.newPage(); const helper = await ctx.newPage(); const out = {};
    for (const v of variants) { await page.setContent(appHtml(v)); await page.waitForTimeout(150); out[v] = await captureSignature({ frame: page.mainFrame(), shot: () => page.screenshot(), helper, settleMs: 40 }); }
    return out;
  } finally { await b.close(); }
}

test("per-axis report: rail vs base differs on layout, screen structure, menus and HUD; colour/font/copy variants differ on none", async () => {
  const s = await sigs(["base", "recolor", "recolor2", "typo", "layout-rail", "layout-burger"]);
  const rail = compareSignatures(s.base, s["layout-rail"]);
  assert.deepEqual(rail.differing.sort(), ["HUD", "layout", "menus", "screen structure"].sort());
  assert.match(JSON.stringify(s["layout-rail"].menus), /bar:left:v/); assert.match(JSON.stringify(s.base.menus), /bar:bottom:h/);
  assert.match(JSON.stringify(s["layout-burger"].menus), /bar:top|button:tr/);
  for (const v of ["recolor", "recolor2", "typo"]) { const c = compareSignatures(s.base, s[v]); assert.deepEqual(c.differing, [], `${v}: ${JSON.stringify(c.axes)}`); assert.equal(c.same, true); }
});

test("per-axis report: ONE differing axis is named and only that axis (menus), and a one-axis round WARNs", async () => {
  const s = await sigs(["base", "layout-rail"]);
  const menuOnly = { ...s.base, menus: s["layout-rail"].menus };
  const c = compareSignatures(s.base, menuOnly);
  assert.deepEqual(c.differing, ["menus"]);
  const rows = pairFindings([{ id: "A", sig: s.base }, { id: "B", sig: menuOnly }], { label: "d" });
  assert.equal(rows.at(-1).status, "WARN"); assert.match(rows.at(-1).detail, /ONE axis/);
  const hudOnly = { ...s.base, hud: s["layout-rail"].hud };
  assert.deepEqual(compareSignatures(s.base, hudOnly).differing, ["HUD"]);
  const gridOnly = { ...s.base, grid: s["layout-rail"].grid };
  assert.deepEqual(compareSignatures(s.base, gridOnly).differing, ["layout"]);
  const structOnly = { ...s.base, tokens: s["layout-burger"] ? (await sigs(["layout-burger"]))["layout-burger"].tokens : [] };
  assert.deepEqual(compareSignatures(s.base, structOnly).differing, ["screen structure"]);
});

test("canvas-only apps: the picture axis tells a redrawn board from the same board in other colours", async () => {
  const s = await sigs(["canvas-a", "canvas-a-recolor", "canvas-b"]);
  assert.equal(compareSignatures(s["canvas-a"], s["canvas-a-recolor"]).same, true, "same drawing, other colours = SAME");
  const c = compareSignatures(s["canvas-a"], s["canvas-b"]);
  assert.deepEqual(c.differing, ["picture"]);
  const rows = pairFindings([{ id: "A", sig: s["canvas-a"] }, { id: "B", sig: s["canvas-a-recolor"] }, { id: "C", sig: s["canvas-b"] }], { label: "canvas" });
  assert.equal(rows.at(-1).status, "FAIL");
});

test("a blank frame is UNVERIFIED, never a PASS", () => {
  const blank = signatureOf({ W: 390, vh: 844, regionVh: 1, n: 0, nodes: [] }, null);
  const rows = pairFindings([{ id: "A", sig: blank }, { id: "B", sig: blank }], { label: "d" });
  assert.equal(rows.length, 1); assert.equal(rows[0].status, "UNVERIFIED");
});

test("why the pixel lint was not enough: options-differ PASSES the colour-only round that structure-differ FAILS", async () => {
  const { rows } = await lintStructure(["base", "recolor"], { args: ["--first-frame-only"] });
  const px = rows.filter((r) => r.check === "options-differ");
  assert.ok(px.some((r) => r.status === "PASS"), `the pixel lint sees a colour change as a difference: ${JSON.stringify(px)}`);
  assert.equal(rollup(rows).status, "FAIL", "and the structural lint refuses it");
});
